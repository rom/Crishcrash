// The game frame. The game runs in an iframe on its own origin; the bridge
// inside talks to us with postMessage (checked against that origin).
import { html, useEffect, useRef, useState } from '../lib.js';
import { state, set } from '../store.js';
import { api } from '../api.js';
import { bridgeSettings } from '../settings.js';
import { fmt } from '../util.js';
import { Chat, Online } from './sidebar.js';
import { sfx } from '../sfx.js';

export function Player({ game, onExit }) {
  const frame = useRef();
  const [phase, setPhase] = useState('starting'); // starting | loading | playing | error
  const [error, setError] = useState('');
  const [hold, setHold] = useState(0);
  const [menu, setMenu] = useState(false);
  const [over, setOver] = useState(null); // {score, left}; left is null without auto return
  const overTimer = useRef(0);
  useEffect(() => () => clearTimeout(overTimer.current), []);
  const [bar, setBar] = useState(true);
  const [url, setUrl] = useState('');
  const [chat, setChat] = useState(false);

  // start (or wake) the game server, then load it
  useEffect(() => {
    let alive = true;
    api.presence(game.id).catch(() => {});
    api.start(game.id)
      .then((r) => { if (alive) { setUrl(r.url); setPhase('loading'); } })
      .catch((e) => { if (alive) { setError((e.data && e.data.detail) || e.message); setPhase('error'); } });
    return () => { alive = false; api.presence('').catch(() => {}); };
  }, [game.id]);

  const send = (msg) => {
    const w = frame.current && frame.current.contentWindow;
    if (w) w.postMessage({ source: 'arcade-launcher', ...msg }, game.origin);
  };
  const focusGame = () => {
    if (frame.current) frame.current.focus();
    send({ type: 'focus' });
  };

  // messages from the bridge
  useEffect(() => {
    function onMsg(e) {
      if (e.origin !== game.origin || !frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data;
      if (!m || m.source !== 'arcade-bridge') return;
      switch (m.type) {
        case 'hello':
        case 'ready':
          send({ type: 'settings', settings: bridgeSettings(state.settings) });
          setPhase('playing');
          break;
        case 'exitProgress':
          setHold(Math.max(0, Math.min(1, Number(m.progress) || 0)));
          break;
        case 'exit':
          setHold(0);
          onExit();
          break;
        case 'menu':
          setMenu((v) => !v);
          break;
        case 'gameover':
          api.played(game.id).catch(() => {});
          {
            // let the game show its own result screen first
            const score = typeof m.score === 'number' ? m.score : null;
            const left = state.settings.autoReturn > 0 ? state.settings.autoReturn : null;
            clearTimeout(overTimer.current);
            overTimer.current = setTimeout(() => setOver({ score, left }), 2000);
          }
          break;
      }
    }
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [game.id, game.origin]);

  // re-send settings when they change
  useEffect(() => { if (phase === 'playing') send({ type: 'settings', settings: bridgeSettings(state.settings) }); }, [state.settings]);

  // auto return after a round
  useEffect(() => {
    if (!over || over.left == null) return;
    if (over.left <= 0) { onExit(); return; }
    const t = setTimeout(() => setOver((o) => o && { ...o, left: o.left - 1 }), 1000);
    return () => clearTimeout(t);
  }, [over]);

  // keyboard while the launcher (not the game) has focus
  useEffect(() => {
    let escAt = 0, raf = 0;
    const tick = () => {
      const p = Math.min(1, (performance.now() - escAt) / state.settings.exitHold);
      setHold(p);
      if (p >= 1) { escAt = 0; setHold(0); onExit(); return; }
      raf = requestAnimationFrame(tick);
    };
    function down(e) {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (e.code === 'F9') { e.preventDefault(); setMenu((v) => !v); }
      if (e.code === 'Escape' && !e.repeat) {
        if (menu) { setMenu(false); focusGame(); return; }
        escAt = performance.now();
        raf = requestAnimationFrame(tick);
      }
    }
    function up(e) {
      if (e.code === 'Escape') { escAt = 0; cancelAnimationFrame(raf); setHold(0); }
    }
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); cancelAnimationFrame(raf); };
  }, [menu]);

  // toolbar auto-hide
  useEffect(() => {
    if (!bar || menu) return;
    const t = setTimeout(() => setBar(false), 3500);
    return () => clearTimeout(t);
  }, [bar, menu]);

  function fullscreen() {
    const el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().then(focusGame).catch(() => {});
  }

  const R = 46, C = 2 * Math.PI * R;
  return html`
    <div class="player" style=${{ '--accent': game.color }} onMouseMove=${(e) => { if (e.clientY < 70) setBar(true); }}>
      ${url && html`
        <iframe ref=${frame} src=${url} title=${game.title} class=${phase === 'playing' ? 'on' : ''}
          allow="gamepad; fullscreen; autoplay"
          referrerpolicy="no-referrer"
          onLoad=${() => { setPhase('playing'); send({ type: 'settings', settings: bridgeSettings(state.settings) }); setTimeout(focusGame, 50); }}></iframe>`}

      ${phase !== 'playing' && html`
        <div class="loading">
          <div class="loading-title">${game.title}</div>
          ${phase === 'error'
            ? html`<p class="error">This game could not be started.</p><p class="small">${error}</p>
                   <button class="btn" onClick=${onExit}>Back to the arcade</button>`
            : html`<div class="spinner"></div><p class="small">${phase === 'starting' ? 'Powering up the cabinet…' : 'Loading…'}</p>`}
        </div>`}

      <div class=${'gbar' + (bar || menu ? ' show' : '')}>
        <button class="btn small ghost" onClick=${onExit} title="Back to the arcade (hold Esc)">⏏ Arcade</button>
        <span class="gtitle">${game.title}</span>
        <span class="hint">Hold <kbd>Esc</kbd> to exit · <kbd>F9</kbd> menu</span>
        <button class="btn small ghost" onClick=${() => setChat((v) => !v)} title="Chat">💬</button>
        <button class="btn small ghost" onClick=${fullscreen} title="Full screen">⛶</button>
      </div>
      <button class="fab-exit" onClick=${onExit} aria-label="Back to the arcade">⏏</button>

      ${hold > 0 && html`
        <div class="hold" aria-hidden="true">
          <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r=${R} class="bg" />
            <circle cx="50" cy="50" r=${R} class="fg" style=${{ strokeDasharray: C, strokeDashoffset: C * (1 - hold) }} /></svg>
          <span>Back to the arcade</span>
        </div>`}

      ${chat && html`<div class="ingame-chat"><${Chat} compact /></div>`}

      ${menu && html`
        <div class="overlay" onClick=${(e) => { if (e.target === e.currentTarget) { setMenu(false); focusGame(); } }}>
          <div class="menu-card">
            <h2>${game.title}</h2>
            <button class="btn" onClick=${() => { setMenu(false); focusGame(); }}>Resume</button>
            <button class="btn ghost" onClick=${() => { setMenu(false); setChat(true); }}>Open chat</button>
            <button class="btn ghost" onClick=${fullscreen}>Toggle full screen</button>
            <button class="btn danger" onClick=${onExit}>Exit to the arcade</button>
            <div class="menu-online"><${Online} /></div>
          </div>
        </div>`}

      ${over && html`
        <div class="round-over">
          <div class="ro-title">Round over</div>
          ${over.score != null && html`<div class="ro-score">${fmt(over.score)}</div>`}
          ${game.best && over.score != null && over.score >= game.best.score && html`<div class="ro-record">New arcade record?</div>`}
          <div class="row">
            <button class="btn" onClick=${() => { sfx.select(); setOver(null); focusGame(); }}>Keep playing</button>
            <button class="btn ghost" onClick=${onExit}>${over.left != null ? `Arcade (${over.left})` : 'Arcade'}</button>
          </div>
        </div>`}
    </div>`;
}
