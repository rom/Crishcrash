// Arcade launcher UI.
import { html, render, useEffect, useRef } from './lib.js';
import { api } from './api.js';
import { state, set, useStore, toast, gameById } from './store.js';
import { loadSettings } from './settings.js';
import { startBackground } from './bg.js';
import { startNav } from './nav.js';
import { sfx, configureSfx } from './sfx.js';
import { Join } from './views/join.js';
import { Games } from './views/games.js';
import { Fame } from './views/fame.js';
import { Settings } from './views/settings.js';
import { Sidebar } from './views/sidebar.js';
import { Player } from './views/player.js';

set({ settings: loadSettings() });

const TABS = [['games', 'Games'], ['fame', 'Hall of Fame'], ['settings', 'Settings']];

// --- data --------------------------------------------------------------------

async function loadGames() {
  const r = await api.games();
  const keep = state.games[state.selected] && state.games[state.selected].id;
  const idx = keep ? Math.max(0, r.games.findIndex((g) => g.id === keep)) : state.selected;
  set({ games: r.games, selected: idx });
}
async function loadScores() {
  set({ scores: await api.scores() });
}

let es = null;
function connect() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.addEventListener('open', () => set({ connected: true }));
  es.addEventListener('error', () => set({ connected: false }));
  es.addEventListener('hello', (e) => {
    const d = JSON.parse(e.data);
    set({ me: d.me, online: d.online || [], chat: d.chat || [] });
    applyStatuses(d.games || []);
  });
  es.addEventListener('presence', (e) => {
    const online = JSON.parse(e.data) || [];
    const counts = {};
    online.forEach((p) => { if (p.game) counts[p.game] = (counts[p.game] || 0) + 1; });
    set((s) => ({ online, games: s.games.map((g) => ({ ...g, playing: counts[g.id] || 0 })) }));
  });
  es.addEventListener('chat', (e) => {
    const m = JSON.parse(e.data);
    set((s) => ({ chat: [...s.chat, m].slice(-200), unread: s.view === 'play' || !s.sidebar ? s.unread + 1 : 0 }));
    if (m.kind === 'chat' && (!state.me || m.from !== state.me.name)) sfx.chat();
    if (m.kind === 'announce') toast('📣 ' + m.text, 'announce', 8000);
    if (m.kind === 'system' && m.text.startsWith('🏆')) { toast(m.text, 'record', 7000); sfx.fanfare(); }
  });
  es.addEventListener('chatCleared', () => set({ chat: [] }));
  es.addEventListener('game', (e) => applyStatuses([JSON.parse(e.data)]));
  es.addEventListener('scores', () => { loadScores().catch(() => {}); loadGames().catch(() => {}); });
  es.addEventListener('kicked', () => { es.close(); set({ me: null }); toast('You were removed from the arcade.', 'error', 10000); });
}

function applyStatuses(list) {
  const by = Object.fromEntries(list.map((s) => [s.id, s.state]));
  set((s) => ({ games: s.games.map((g) => (by[g.id] ? { ...g, state: by[g.id] } : g)) }));
}

// --- actions -----------------------------------------------------------------

function play(g) {
  if (!g || state.view === 'play') return;
  sfx.select();
  set({ view: 'play', playing: g, prevView: state.view === 'play' ? 'games' : state.view });
}

function exitGame() {
  if (state.view !== 'play') return;
  sfx.back();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  set({ view: 'games', playing: null });
  loadScores().catch(() => {});
  setTimeout(() => window.focus(), 0);
}

function onButton(b) {
  if (!state.me || state.view === 'play') return false;
  const tabs = TABS.map((t) => t[0]);
  const ti = tabs.indexOf(state.view);
  if (b === 'next' || b === 'prev') {
    const n = (ti + (b === 'next' ? 1 : tabs.length - 1)) % tabs.length;
    sfx.move();
    set({ view: tabs[n] });
    return true;
  }
  if (state.view !== 'games') {
    if (b === 'b') { sfx.back(); set({ view: 'games' }); return true; }
    return false;
  }
  const n = state.games.length;
  if (!n) return false;
  if (b === 'left' || b === 'up') { sfx.move(); set({ selected: (state.selected + n - 1) % n }); return true; }
  if (b === 'right' || b === 'down') { sfx.move(); set({ selected: (state.selected + 1) % n }); return true; }
  if (b === 'a' || b === 'start') { play(state.games[state.selected]); return true; }
  return false;
}

// --- components --------------------------------------------------------------

function TopBar() {
  const s = state;
  return html`
    <header class="topbar">
      <div class="logo"><span class="logo-word">ARCADE</span></div>
      <nav class="tabs" role="tablist">
        ${TABS.map(([k, label]) => html`
          <button role="tab" aria-selected=${s.view === k} class=${s.view === k ? 'on' : ''}
            onClick=${() => { sfx.move(); set({ view: k }); }}>${label}</button>`)}
      </nav>
      <div class="topbar-me">
        <span class=${'conn ' + (s.connected ? 'ok' : 'down')} title=${s.connected ? 'Connected' : 'Reconnecting…'}></span>
        <button class="pill" onClick=${() => set((x) => ({ sidebar: !x.sidebar, unread: 0 }))} title="Players and chat">
          👥 ${s.online.length} ${s.unread > 0 && html`<b class="unread">${s.unread}</b>`}
        </button>
        ${s.me && html`<button class="pill name" style=${{ '--c': s.me.color }} onClick=${() => set({ view: 'settings' })}>${s.me.name}</button>`}
      </div>
    </header>`;
}

function Toasts() {
  return html`<div class="toasts" aria-live="polite">
    ${state.toasts.map((t) => html`<div class=${'toast ' + t.kind} key=${t.id}>${t.text}</div>`)}
  </div>`;
}

function App() {
  const s = useStore();
  const canvas = useRef();
  const bg = useRef();
  useEffect(() => {
    bg.current = startBackground(canvas.current, () => {
      const g = state.view === 'games' ? state.games[state.selected] : null;
      return g ? g.color : '#ff4fd8';
    });
    const stop = startNav(() => state.settings, onButton);
    return stop;
  }, []);
  useEffect(() => {
    configureSfx(s.settings.sound, s.settings.volume);
    document.documentElement.classList.toggle('crt', !!s.settings.crt);
    document.documentElement.classList.toggle('still', !s.settings.motion);
    if (!bg.current) return;
    if (s.view === 'play') bg.current.pause();
    else if (s.settings.motion) bg.current.resume();
    else bg.current.still();
  }, [s.view, s.settings, s.selected]);

  const joined = !!s.me;
  return html`
    <canvas class="bg" ref=${canvas} aria-hidden="true"></canvas>
    <div class="crt-overlay" aria-hidden="true"></div>
    ${!joined && s.config && html`<${Join} onJoined=${() => { connect(); }} />`}
    ${joined && html`
      <div class=${'shell' + (s.view === 'play' ? ' behind' : '')}>
        <${TopBar} />
        <div class="body">
          <main class="main">
            ${s.view === 'games' && html`<${Games} onPlay=${play} />`}
            ${s.view === 'fame' && html`<${Fame} />`}
            ${s.view === 'settings' && html`<${Settings} />`}
          </main>
          <${Sidebar} />
        </div>
      </div>
      ${s.view === 'play' && s.playing && html`<${Player} game=${gameById(s.playing.id) || s.playing} onExit=${exitGame} />`}`}
    <${Toasts} />`;
}

// --- boot --------------------------------------------------------------------

async function boot() {
  try {
    const [config, me] = await Promise.all([api.config(), api.me()]);
    set({ config, me: me.player, needPassphrase: !!(config.needPassphrase && !me.player) });
    await Promise.all([loadGames(), loadScores()]);
    if (me.player) connect();
  } catch (e) {
    toast('The arcade server is not reachable: ' + e.message, 'error', 60000);
  }
  if (matchMedia('(max-width: 900px)').matches) set({ sidebar: false });
}

render(html`<${App} />`, document.getElementById('app'));
boot();
setInterval(() => { if (state.me && state.view !== 'play') loadGames().catch(() => {}); }, 30000);
