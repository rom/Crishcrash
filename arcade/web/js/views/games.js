import { html, useEffect, useRef } from '../lib.js';
import { state, set } from '../store.js';
import { fmt, prettyDetail } from '../util.js';
import { sfx } from '../sfx.js';

const STATE_LABEL = { running: 'Ready', starting: 'Starting', stopped: 'Sleeping', crashed: 'Restarting', failed: 'Offline' };

export function Cover({ game, big }) {
  const style = { '--accent': game.color || '#ff4fd8' };
  return html`
    <div class=${'cover' + (big ? ' big' : '')} style=${style}>
      <div class="cover-art">
        <span class="cover-glyph">${game.title.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase()}</span>
      </div>
      ${game.cover && html`<img src=${'img/covers/' + game.cover} alt="" loading="lazy" onError=${(e) => (e.target.style.display = 'none')} />`}
    </div>`;
}

export function Games({ onPlay }) {
  const s = state;
  const games = s.games;
  const g = games[s.selected] || games[0];
  const rail = useRef();
  useEffect(() => {
    const el = rail.current && rail.current.querySelector('.card.sel');
    if (el) el.scrollIntoView({ behavior: s.settings.motion ? 'smooth' : 'auto', inline: 'center', block: 'nearest' });
  }, [s.selected]);
  if (!g) return html`<div class="empty">No games configured.</div>`;
  const players = s.online.filter((p) => p.game === g.id);

  return html`
    <section class="games" style=${{ '--accent': g.color }}>
      <div class="hero" key=${g.id}>
        <div class="hero-media">
          <${Cover} game=${g} big />
          <div class="hero-shade"></div>
        </div>
        <div class="hero-info">
          <div class="chips">
            <span class="chip">${g.genre}</span>
            <span class="chip">${g.players} player${g.players === '1' ? '' : 's'}</span>
            ${(g.tags || []).slice(0, 3).map((t) => html`<span class="chip ghost">${t}</span>`)}
          </div>
          <h1 class="hero-title">${g.title}</h1>
          <p class="tagline">${g.tagline}</p>
          <p class="desc">${g.description}</p>
          <div class="hero-row">
            <button class="btn play" onClick=${() => onPlay(g)} disabled=${g.state === 'failed'}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg> Play
            </button>
            <div class=${'status ' + g.state}><i></i>${STATE_LABEL[g.state] || g.state}</div>
            ${players.length > 0 && html`<div class="playing-now">${players.length} playing now</div>`}
          </div>
          <div class="hero-grid">
            <div class="panel">
              <h3>Controls</h3>
              <dl class="controls">
                ${(g.controls || []).map((c) => html`<dt><kbd>${c.keys}</kbd></dt><dd>${c.action}</dd>`)}
              </dl>
              ${g.nativeGamepad ? html`<p class="small">🎮 Native gamepad support</p>` : html`<p class="small">🎮 Gamepad via the arcade</p>`}
            </div>
            <div class="panel record">
              <h3>Arcade record</h3>
              ${g.best ? html`
                <div class="rec-score">${fmt(g.best.score)}</div>
                <div class="rec-name">${g.best.name}</div>
                <div class="small">${prettyDetail(g.best.detail)}</div>`
              : html`<p class="small">${g.hasScores ? 'No scores yet. Be the first!' : 'This game keeps no high scores.'}</p>`}
              <button class="link" onClick=${() => set({ view: 'fame', fameGame: g.id })}>Hall of fame →</button>
            </div>
          </div>
        </div>
      </div>

      <div class="rail" ref=${rail} role="listbox" aria-label="Games">
        ${games.map((x, i) => html`
          <button class=${'card' + (i === s.selected ? ' sel' : '')} style=${{ '--accent': x.color }}
            role="option" aria-selected=${i === s.selected}
            onClick=${() => { if (i === s.selected) onPlay(x); else { sfx.move(); set({ selected: i }); } }}
            onMouseEnter=${() => { if (i !== s.selected) { set({ selected: i }); } }}>
            <${Cover} game=${x} />
            <span class="card-title">${x.title}</span>
            <span class=${'dot ' + x.state}></span>
            ${x.playing > 0 && html`<span class="badge">${x.playing}</span>`}
          </button>`)}
      </div>
      <p class="nav-hint"><kbd>←</kbd><kbd>→</kbd> choose · <kbd>Enter</kbd> play · <kbd>Q</kbd><kbd>E</kbd> switch tab · 🎮 supported</p>
    </section>`;
}
