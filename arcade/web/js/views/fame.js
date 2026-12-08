import { html } from '../lib.js';
import { state, set } from '../store.js';
import { fmt, ago, prettyDetail } from '../util.js';

const MEDAL = ['🥇', '🥈', '🥉'];

export function Fame() {
  const b = state.scores;
  const games = state.games.filter((g) => g.hasScores);
  const focus = state.fameGame;
  if (!b) return html`<div class="empty">Loading the hall of fame…</div>`;
  const champs = b.champions || [];
  const order = focus ? [...games.filter((g) => g.id === focus), ...games.filter((g) => g.id !== focus)] : games;
  return html`
    <section class="fame">
      <header class="fame-head">
        <h1>Hall of Fame</h1>
        <p>Best scores across the cabinet, read straight from every game's own verified high score table.</p>
      </header>
      ${champs.length > 0 && html`
        <div class="podium">
          ${[1, 0, 2].map((i) => champs[i] && html`
            <div class=${'step s' + (i + 1)}>
              <div class="medal">${MEDAL[i]}</div>
              <div class="pname">${champs[i].name}</div>
              <div class="small">${champs[i].gold}× gold · ${champs[i].silver}× silver · ${champs[i].bronze}× bronze</div>
              <div class="block">${i + 1}</div>
            </div>`)}
        </div>`}
      <div class="tables">
        ${order.map((g) => {
          const es = (b.games && b.games[g.id]) || [];
          return html`
            <div class=${'table-card' + (g.id === focus ? ' focus' : '')} style=${{ '--accent': g.color }} key=${g.id}>
              <h2><span class="swatch"></span>${g.title}</h2>
              ${es.length === 0 ? html`<p class="small">No scores yet.</p>` : html`
                <ol>
                  ${es.map((e, i) => html`
                    <li class=${i < 3 ? 'top' + (i + 1) : ''}>
                      <span class="rank">${i + 1}</span>
                      <span class="who">${e.name}${e.detail ? html`<small>${prettyDetail(e.detail)}</small>` : ''}</span>
                      <span class="pts">${fmt(e.score)}</span>
                      <span class="when">${ago(e.date)}</span>
                    </li>`)}
                </ol>`}
            </div>`;
        })}
      </div>
      ${focus && html`<button class="link" onClick=${() => set({ fameGame: null })}>Show all games in catalog order</button>`}
    </section>`;
}
