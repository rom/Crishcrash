// DOM user interface: screens, HUD, dialogs, toasts, settings, top list.
// All dynamic text goes through textContent (never innerHTML with data).

import { LEVELS, DIFFICULTIES, MENU_LEVEL } from './levels.js';
import { KINDS, BONUSES, BONUS_BY_ID, SPECIALS, PALETTES } from './pieces.js';
import { ACTIONS, DEFAULT_KEYS, THEMES, keyLabel, loadProgress } from './settings.js';
import { bonusIcon, kindIcon, prismIcon } from './sprites.js';
import { formatNumber } from './util.js';
import { api } from './api.js';

/** Hyperscript helper: h('div.cls#id', {attrs}, ...children) */
export function h(sel, attrs, ...kids) {
  const [tagPart, ...rest] = sel.split(/(?=[.#])/);
  const el = document.createElement(tagPart || 'div');
  for (const r of rest) {
    if (r[0] === '.') el.classList.add(r.slice(1));
    else if (r[0] === '#') el.id = r.slice(1);
  }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    kids.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const $ = (id) => document.getElementById(id);

function starsEl(n, max = 3) {
  return h('span.stars', Array.from({ length: max }, (_, i) => h(i < n ? 'span.star.on' : 'span.star', '★')));
}

function iconCanvas(c, cls = 'icon') {
  c.classList.add(cls);
  return c;
}

export class UI {
  constructor(app) {
    this.app = app;
    this.modalStack = [];
    this.iconCache = new Map();
    this.bindStatic();
  }

  get settings() { return this.app.settings; }

  bindStatic() {
    $('btn-play').addEventListener('click', () => { this.app.sfx('click'); this.app.startGame(this.settings.difficulty, 0); });
    $('btn-levels').addEventListener('click', () => { this.app.sfx('click'); this.showLevels(); });
    $('btn-scores').addEventListener('click', () => { this.app.sfx('click'); this.showScores(); });
    $('btn-settings').addEventListener('click', () => { this.app.sfx('click'); this.showSettings(); });
    $('btn-help').addEventListener('click', () => { this.app.sfx('click'); this.showHelp(); });
    $('btn-pause').addEventListener('click', () => this.togglePause());
    $('btn-hint').addEventListener('click', () => this.app.game.action('hint'));
    $('btn-hammer').addEventListener('click', () => this.app.game.toggleMode('hammer'));
    $('btn-freeswap').addEventListener('click', () => this.app.game.toggleMode('freeSwap'));
    $('btn-shuffle').addEventListener('click', () => this.app.game.useShuffle());
    $('btn-mute').addEventListener('click', () => this.toggleMute());
    this.renderDifficulties();
  }

  // ---- screens -----------------------------------------------------------------

  showTitle() {
    this.closeAllModals();
    this.showHud(false);
    $('screen-title').hidden = false;
    this.app.renderer.setLevel(MENU_LEVEL, null);
    this.renderDifficulties();
    this.app.audio.playSong('menu');
  }

  hideTitle() { $('screen-title').hidden = true; }

  renderDifficulties() {
    const box = $('difficulty-picker');
    box.replaceChildren(...DIFFICULTIES.map((d) => h('button.chip', {
      type: 'button',
      'data-diff': d.id,
      'aria-pressed': String(d.id === this.settings.difficulty),
      onclick: () => {
        this.app.sfx('select');
        this.app.updateSettings({ difficulty: d.id });
        this.renderDifficulties();
      },
    }, d.name)));
    const d = DIFFICULTIES.find((x) => x.id === this.settings.difficulty) || DIFFICULTIES[2];
    $('difficulty-desc').textContent =
      `${d.lives} ${d.lives === 1 ? 'life' : 'lives'} · ${Math.round(d.moves * 100)}% moves · ` +
      `${d.colors >= 1 ? 'more colours' : d.colors < 0 ? 'fewer colours' : 'standard colours'} · ` +
      `score ×${d.score}${d.drain ? ' · health drains every move' : ''}${d.hint ? '' : ' · no hints'}`;
  }

  showHud(on) {
    $('hud').hidden = !on;
    $('powerbar').hidden = !on;
    document.body.classList.toggle('playing', on);
    if (on) this.hideTitle();
  }

  // ---- HUD -----------------------------------------------------------------------

  updateHud(s) {
    $('hud-level').textContent = `Level ${s.level + 1}`;
    $('hud-level-name').textContent = s.levelName;
    $('hud-diff').textContent = s.difficulty.name;
    $('hud-diff').dataset.diff = s.difficulty.id;
    this.setNumber($('hud-score'), s.score);
    $('hud-moves').textContent = s.moves;
    $('hud-moves').classList.toggle('low', s.moves <= 5);
    $('hud-lives').textContent = s.lives;
    const hp = Math.max(0, s.health / s.maxHealth);
    $('hud-health').style.width = `${hp * 100}%`;
    $('hud-health').classList.toggle('low', hp < 0.3);
    $('hud-health-text').textContent = `${Math.round(s.health)} / ${s.maxHealth}`;
    $('hud-shield').hidden = !s.shield;
    $('hud-mult').hidden = s.mult.factor <= 1;
    $('hud-mult').textContent = `×${s.mult.factor} for ${s.mult.turns} move${s.mult.turns === 1 ? '' : 's'}`;
    // star progress bar
    const max = s.stars[2];
    const fill = Math.min(1, s.levelScore / max);
    $('star-fill').style.width = `${fill * 100}%`;
    const marks = $('star-marks');
    if (marks.dataset.key !== s.stars.join()) {
      marks.dataset.key = s.stars.join();
      marks.replaceChildren(...s.stars.map((v) => h('span.mark', { style: { left: `${(v / max) * 100}%` } }, '★')));
    }
    [...marks.children].forEach((m, i) => m.classList.toggle('on', s.levelScore >= s.stars[i]));
    // goals
    const goals = $('hud-goals');
    goals.replaceChildren(...s.goals.map((g) => h(g.done ? 'li.goal.done' : 'li.goal',
      this.goalIcon(g), h('span.goal-label', g.label), h('span.goal-text', g.done ? '✔' : g.text))));
    // power-ups
    const pu = (id, n, active) => {
      const b = $(id);
      b.querySelector('.count').textContent = n;
      b.disabled = n <= 0 && !active;
      b.classList.toggle('active', !!active);
    };
    pu('btn-hammer', s.powerups.hammer, s.mode === 'hammer');
    pu('btn-freeswap', s.powerups.freeSwap, s.mode === 'freeSwap');
    pu('btn-shuffle', s.powerups.shuffle, false);
  }

  setNumber(el, v) {
    const old = Number(el.dataset.v || 0);
    el.dataset.v = v;
    if (old === v) return;
    const start = performance.now();
    const step = (now) => {
      const f = Math.min(1, (now - start) / 400);
      el.textContent = formatNumber(old + (v - old) * f);
      if (f < 1 && Number(el.dataset.v) === v) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  goalIcon(g) {
    const k = `${g.g.type}:${g.kind ?? ''}:${this.settings.palette}`;
    if (!this.iconCache.has(k)) {
      let el;
      if (g.g.type === 'collect') el = iconCanvas(kindIcon(g.kind, 64, (PALETTES[this.settings.palette] || PALETTES.classic)[g.kind]));
      else el = h('span.goal-glyph', { 'data-goal': g.g.type }, { score: '★', ice: '❄', rocks: '▣', cages: '#', bombs: '✹', bonus: '❀' }[g.g.type] || '•');
      this.iconCache.set(k, el);
    }
    const cached = this.iconCache.get(k);
    return cached.tagName === 'CANVAS' ? copyCanvas(cached) : cached.cloneNode(true);
  }

  damageFlash(text) {
    const el = $('hud-health').parentElement;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
    this.toast(text, 'bad');
  }

  toast(text, type = 'info', icon = null) {
    const t = h(`div.toast.${type}`, icon, h('span', text));
    $('toasts').append(t);
    setTimeout(() => t.classList.add('out'), 2200);
    setTimeout(() => t.remove(), 2700);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }

  bonusToast(id, name, desc) {
    const icon = iconCanvas(bonusIcon(id, 72), 'toast-icon');
    this.toast(`${name}: ${desc}`, 'good', icon);
  }

  // ---- modals --------------------------------------------------------------------

  /** Shows a dialog; resolves with the id of the pressed button. */
  modal({ title, body = [], buttons = [{ id: 'ok', label: 'OK', primary: true }], cls = '', dismiss = null }) {
    return new Promise((resolve) => {
      const close = (id) => {
        wrap.classList.add('closing');
        setTimeout(() => wrap.remove(), 180);
        this.modalStack = this.modalStack.filter((m) => m !== entry);
        resolve(id);
      };
      const btns = buttons.map((b) => h(b.primary ? 'button.btn.primary' : 'button.btn', {
        type: 'button',
        onclick: () => { this.app.sfx('click'); close(b.id); },
      }, b.label));
      const dlg = h(`div.dialog${cls ? '.' + cls : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        title ? h('h2', title) : null,
        h('div.dialog-body', body),
        btns.length ? h('div.dialog-buttons', btns) : null);
      const wrap = h('div.modal', dlg);
      if (dismiss) wrap.addEventListener('click', (e) => { if (e.target === wrap) close(dismiss); });
      const entry = { close, dismiss };
      this.modalStack.push(entry);
      $('modals').append(wrap);
      setTimeout(() => (btns.find((b) => b.classList.contains('primary')) || btns[0])?.focus(), 50);
    });
  }

  closeTopModal() {
    const top = this.modalStack[this.modalStack.length - 1];
    if (top && top.dismiss) { top.close(top.dismiss); return true; }
    return false;
  }

  closeAllModals() {
    for (const m of [...this.modalStack]) m.close('closed');
  }

  // ---- level flow dialogs ----------------------------------------------------------

  async levelIntro(level, index) {
    const goals = h('ul.goal-list', level.goals.map((g) => h('li', this.describeGoal(g))));
    await this.modal({
      title: `Level ${index + 1}: ${level.name}`,
      cls: 'intro',
      body: [
        h('p.story', level.story),
        h('h3', 'Goals'),
        goals,
        h('p.meta', `${level.moves} moves · ${level.kinds.length} colours · ${level.diff.name}`),
      ],
      buttons: [{ id: 'go', label: 'Play!', primary: true }],
    });
  }

  describeGoal(g) {
    switch (g.type) {
      case 'score': return `Score ${g.target.toLocaleString()} points`;
      case 'collect': return `Collect ${g.count} × ${KINDS[g.kind].name}`;
      case 'ice': return 'Break all the ice';
      case 'rocks': return 'Smash all stone blocks (match next to them)';
      case 'cages': return 'Open all cages (match the caged pieces)';
      case 'bombs': return `Defuse ${g.count} time bombs (match them before they reach 0)`;
      case 'bonus': return `Collect ${g.count} bonus treats`;
      default: return g.type;
    }
  }

  async levelComplete({ level, stars, levelScore, total, last }, starSfx) {
    const st = h('div.big-stars', [0, 1, 2].map(() => h('span.star', '★')));
    setTimeout(() => {
      [...st.children].forEach((s, i) => {
        if (i < stars) setTimeout(() => { s.classList.add('on'); starSfx(i); }, 350 * i);
      });
    }, 200);
    return this.modal({
      title: last ? 'You conquered the Dragon’s Hoard!' : 'Level Complete!',
      cls: 'complete',
      body: [st, h('p.score-line', 'Level score ', h('b', formatNumber(levelScore))), h('p.score-line', 'Total score ', h('b', formatNumber(total)))],
      buttons: last ? [{ id: 'next', label: 'Continue', primary: true }] : [{ id: 'menu', label: 'End game' }, { id: 'next', label: 'Next level', primary: true }],
    });
  }

  levelFailed({ reason, lives, level, goals }) {
    return this.modal({
      title: reason === 'health' ? 'Out of health' : 'Out of moves',
      cls: 'failed',
      body: [
        h('p', `You lost a life on ${level.name}. ${lives} ${lives === 1 ? 'life' : 'lives'} left.`),
        h('ul.goal-list', goals.map((g) => h(g.done ? 'li.done' : 'li', `${g.label}: ${g.done ? 'done' : g.text}`))),
      ],
      buttons: [{ id: 'menu', label: 'End game' }, { id: 'retry', label: 'Try again', primary: true }],
    });
  }

  async gameOver({ victory, score, level, difficulty, seconds, token }) {
    const diffName = DIFFICULTIES.find((d) => d.id === difficulty)?.name || difficulty;
    const nameInput = h('input#name-input', {
      type: 'text', maxLength: this.app.config.maxNameLength || 16, value: this.settings.playerName || '',
      placeholder: 'Your name', autocomplete: 'nickname', spellcheck: false,
    });
    const status = h('p.status');
    const canSubmit = score > 0;
    const body = [
      h('p.final-score', formatNumber(score)),
      h('p.meta', `${diffName} · reached level ${level} · ${Math.floor(seconds / 60)}m ${seconds % 60}s`),
    ];
    if (canSubmit) body.push(h('label.name-label', 'Enter the top 10:', nameInput), status);
    const choice = await this.modal({
      title: victory ? 'Victory!' : 'Game Over',
      cls: victory ? 'victory' : 'gameover',
      body,
      buttons: canSubmit ? [{ id: 'skip', label: 'Skip' }, { id: 'submit', label: 'Submit score', primary: true }] : [{ id: 'ok', label: 'Back to menu', primary: true }],
    });
    if (choice !== 'submit') return;
    const name = nameInput.value.trim().slice(0, 32);
    if (!name) return;
    this.app.updateSettings({ playerName: name });
    if (!token) {
      this.toast('Server not reachable: score not submitted', 'warn');
      return;
    }
    try {
      const r = await api.submit({ token, name, score, level, difficulty });
      this.toast(r.rank <= (this.app.config.topN || 10) ? `You are #${r.rank} in the top list!` : `Score saved (rank ${r.rank})`, 'good');
      await this.showScores(difficulty, r.rank);
    } catch (e) {
      this.toast(`Could not submit score: ${e.message}`, 'bad');
    }
  }

  // ---- pause -------------------------------------------------------------------

  async togglePause() {
    const g = this.app.game;
    if (g.state !== 'playing') return;
    if (g.paused) { this.closeTopModal(); return; }
    g.paused = true;
    const choice = await this.modal({
      title: 'Paused',
      cls: 'pause',
      body: [h('p', `${g.level.name} · ${g.diff.name}`)],
      buttons: [
        { id: 'quit', label: 'Quit game' },
        { id: 'restart', label: 'Restart level' },
        { id: 'settings', label: 'Settings' },
        { id: 'resume', label: 'Resume', primary: true },
      ],
      dismiss: 'resume',
    });
    if (choice === 'settings') {
      await this.showSettings();
      g.paused = false;
      this.togglePause();
      return;
    }
    if (choice === 'restart') {
      const ok = await this.modal({ title: 'Restart level?', body: [h('p', 'This costs a life.')], buttons: [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Restart', primary: true }] });
      if (ok === 'yes') {
        g.tw.clear();
        g.paused = false;
        g.lives--;
        if (g.lives <= 0) { g.totalScore += g.levelScore; g.levelScore = 0; await g.gameOver(false); }
        else g.startLevel(g.levelIndex);
        return;
      }
    } else if (choice === 'quit') {
      const ok = await this.modal({ title: 'Quit game?', body: [h('p', 'Your score so far can still be entered in the top list.')], buttons: [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Quit', primary: true }] });
      if (ok === 'yes') {
        g.tw.clear();
        g.paused = false;
        g.busy = true;
        await g.gameOver(false, true);
        return;
      }
    }
    g.paused = false;
  }

  toggleMute() {
    this.app.updateSettings({ muted: !this.settings.muted });
    this.toast(this.settings.muted ? 'Sound muted' : 'Sound on', 'info');
  }

  toggleMusic() {
    this.app.updateSettings({ musicOn: !this.settings.musicOn });
    this.toast(this.settings.musicOn ? 'Music on' : 'Music off', 'info');
  }

  // ---- levels --------------------------------------------------------------------

  async showLevels() {
    const diff = this.settings.difficulty;
    const prog = loadProgress()[diff] || { unlocked: 0, stars: {} };
    const grid = h('div.level-grid');
    let resolveFn;
    const cards = LEVELS.map((L, i) => {
      const locked = i > prog.unlocked;
      return h(locked ? 'button.level-card.locked' : 'button.level-card', {
        type: 'button',
        disabled: locked,
        style: { '--c1': L.bg.mid, '--c2': L.bg.bottom },
        onclick: () => { this.app.sfx('click'); resolveFn(i); },
      }, h('span.num', String(i + 1)), h('span.name', L.name), starsEl(prog.stars[i] || 0), locked ? h('span.lock', '🔒︎') : null);
    });
    grid.append(...cards);
    const p = new Promise((r) => { resolveFn = r; });
    const m = this.modal({
      title: `Levels · ${DIFFICULTIES.find((d) => d.id === diff).name}`,
      cls: 'levels',
      body: [grid, h('p.meta', 'Complete a level to unlock the next one. Progress is kept per difficulty.')],
      buttons: [{ id: 'close', label: 'Close', primary: true }],
      dismiss: 'close',
    });
    const res = await Promise.race([p, m]);
    if (typeof res === 'number') {
      this.closeTopModal();
      this.app.startGame(diff, res);
    }
  }

  // ---- top list --------------------------------------------------------------------

  async showScores(initial = 'all', highlightRank = 0) {
    const tabs = h('div.tabs');
    const table = h('div.score-table');
    const load = async (d) => {
      [...tabs.children].forEach((t) => t.setAttribute('aria-selected', String(t.dataset.d === d)));
      table.replaceChildren(h('p.meta', 'Loading…'));
      try {
        const r = await api.top(d);
        if (!r.entries.length) { table.replaceChildren(h('p.meta', 'No scores yet. Be the first!')); return; }
        const rows = r.entries.map((e, i) => h(i + 1 === highlightRank && d === initial ? 'tr.me' : 'tr',
          h('td.rank', i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1)),
          h('td.name', e.name),
          h('td.score', formatNumber(e.score)),
          h('td.lvl', String(e.level)),
          h('td.diff', DIFFICULTIES.find((x) => x.id === e.difficulty)?.name || e.difficulty),
          h('td.date', new Date(e.date).toLocaleDateString())));
        table.replaceChildren(h('table',
          h('thead', h('tr', h('th', '#'), h('th', 'Name'), h('th', 'Score'), h('th', 'Lvl'), h('th', 'Difficulty'), h('th', 'Date'))),
          h('tbody', rows)));
      } catch (e) {
        table.replaceChildren(h('p.meta', `Top list unavailable: ${e.message}`));
      }
    };
    tabs.append(...[{ id: 'all', name: 'All' }, ...DIFFICULTIES].map((d) => h('button.tab', {
      type: 'button', 'data-d': d.id, role: 'tab', onclick: () => { this.app.sfx('click'); load(d.id); },
    }, d.name)));
    load(initial);
    await this.modal({ title: 'Top 10', cls: 'scores', body: [tabs, table], buttons: [{ id: 'close', label: 'Close', primary: true }], dismiss: 'close' });
  }

  // ---- help ------------------------------------------------------------------------

  async showHelp() {
    const pal = PALETTES[this.settings.palette] || PALETTES.classic;
    const kinds = h('div.icon-grid', KINDS.map((k, i) => h('div.icon-item', iconCanvas(kindIcon(i, 72, pal[i])), h('span', k.name), h('small', k.family))));
    const specials = h('ul.help-list',
      h('li', h('b', 'Match 4 in a line'), ` → ${SPECIALS.lineV.name}/${SPECIALS.lineH.name}: clears a whole column or row.`),
      h('li', h('b', 'Match in an L or T shape'), ` → ${SPECIALS.bomb.name}: explodes a 3×3 area.`),
      h('li', iconCanvas(prismIcon(40), 'inline-icon'), h('b', 'Match 5 in a line'), ` → ${SPECIALS.prism.name}: swap it with any piece to clear that colour.`),
      h('li', h('b', 'Swap two specials'), ' for huge combos: crosses, mega-bombs, colour storms and a full board clear (prism + prism).'));
    const obstacles = h('ul.help-list',
      h('li', h('b', 'Ice'), ': match pieces on it to crack it. Thick ice needs two hits.'),
      h('li', h('b', 'Stone blocks'), ': match next to them or blast them. Granite takes three hits.'),
      h('li', h('b', 'Cages'), ': caged pieces cannot move. Match them to open the cage.'),
      h('li', h('b', 'Time bombs'), ': the counter drops every move. Match them in time or lose health.'));
    const bonusGrid = h('div.icon-grid.bonuses', BONUSES.map((b) => h(`div.icon-item.cat-${b.cat}`, iconCanvas(bonusIcon(b.id, 72)), h('span', b.name), h('small', b.desc))));
    const k = this.settings.keys;
    const controls = h('ul.help-list',
      h('li', 'Mouse / touch: drag a piece onto a neighbour, or tap two neighbours.'),
      h('li', `Keyboard: ${keyLabel(k.up[0])}${keyLabel(k.left[0])}${keyLabel(k.down[0])}${keyLabel(k.right[0])} move the cursor, ${keyLabel(k.select[0])} selects, then a direction swaps.`),
      h('li', `${keyLabel(k.hint[0])} hint · ${keyLabel(k.hammer[0])} hammer · ${keyLabel(k.freeSwap[0])} free swap · ${keyLabel(k.shuffle[0])} shuffle · ${keyLabel(k.pause[0])} pause · ${keyLabel(k.mute[0])} mute`));
    await this.modal({
      title: 'How to play',
      cls: 'help',
      body: [
        h('p', 'Swap neighbouring pieces to line up three or more of the same kind. Reach every goal of the level before you run out of moves or health.'),
        h('h3', 'Gems, metals, stones & boulders'), kinds,
        h('h3', 'Special pieces'), specials,
        h('h3', 'Obstacles'), obstacles,
        h('h3', 'Fruits, candy & cookies'),
        h('p.meta', 'Treats drop onto the board now and then. Make a match right next to one (or blast it) to collect it.'),
        bonusGrid,
        h('h3', 'Health, lives & power-ups'),
        h('ul.help-list',
          h('li', 'Health drops from exploding time bombs, invalid swaps (on harder difficulties) and on Super Hard / Insane a little every move. At zero health you lose a life.'),
          h('li', 'Running out of moves also costs a life. With no lives left the game is over.'),
          h('li', 'Hammer smashes any tile, Free swap allows one swap without a match, Shuffle mixes the board.')),
        h('h3', 'Controls'), controls,
      ],
      buttons: [{ id: 'close', label: 'Got it!', primary: true }],
      dismiss: 'close',
    });
  }

  // ---- settings --------------------------------------------------------------------

  async showSettings() {
    const s = this.settings;
    const upd = (patch) => this.app.updateSettings(patch);
    const range = (label, key, min, max, step, fmt) => {
      const out = h('output', fmt(s[key]));
      const input = h('input', {
        type: 'range', min, max, step, value: s[key],
        oninput: (e) => { const v = Number(e.target.value); out.textContent = fmt(v); upd({ [key]: v }); },
      });
      return h('label.row', h('span', label), input, out);
    };
    const check = (label, key) => h('label.row.check', h('span', label), h('input', {
      type: 'checkbox', checked: !!s[key], onchange: (e) => { upd({ [key]: e.target.checked }); this.app.sfx('click'); },
    }));
    const select = (label, key, options) => h('label.row', h('span', label), h('select', {
      onchange: (e) => upd({ [key]: e.target.value }),
    }, options.map(([v, n]) => h('option', { value: v, selected: s[key] === v }, n))));

    const themeGrid = h('div.theme-grid', Object.entries(THEMES).map(([id, t]) => h('button.theme-card', {
      type: 'button', 'data-theme-preview': id, 'aria-pressed': String(s.theme === id),
      onclick: (e) => {
        upd({ theme: id });
        this.app.sfx('select');
        [...themeGrid.children].forEach((c) => c.setAttribute('aria-pressed', String(c === e.currentTarget)));
      },
    }, h('span.swatch', { style: { background: t.accent } }), t.name)));

    const keyRows = h('div.keys');
    let capturing = null;
    const renderKeys = () => {
      keyRows.replaceChildren(...ACTIONS.map((a) => h('div.key-row', h('span', a.label), ...[0, 1].map((slot) => h('button.keybtn', {
        type: 'button',
        'data-capturing': String(capturing && capturing.a === a.id && capturing.slot === slot),
        onclick: () => {
          capturing = { a: a.id, slot };
          renderKeys();
        },
      }, capturing && capturing.a === a.id && capturing.slot === slot ? 'press a key…' : keyLabel(this.settings.keys[a.id][slot]))))));
    };
    renderKeys();
    this.keyCapture = (e) => {
      if (!capturing) return false;
      e.preventDefault();
      e.stopPropagation();
      const keys = JSON.parse(JSON.stringify(this.settings.keys));
      const code = e.code === 'Backspace' || e.code === 'Delete' ? '' : e.code;
      if (code) for (const a of Object.keys(keys)) keys[a] = keys[a].map((c) => (c === code ? '' : c)); // unbind elsewhere
      keys[capturing.a][capturing.slot] = code;
      capturing = null;
      upd({ keys });
      renderKeys();
      return true;
    };

    const nameInput = h('input', {
      type: 'text', value: s.playerName, maxLength: this.app.config.maxNameLength || 16, placeholder: 'Player name',
      onchange: (e) => upd({ playerName: e.target.value.trim() }),
    });

    await this.modal({
      title: 'Settings',
      cls: 'settings',
      body: [
        h('section', h('h3', 'Player'), h('label.row', h('span', 'Name'), nameInput)),
        h('section', h('h3', 'Sound'),
          range('Music volume', 'musicVolume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
          range('Effects volume', 'sfxVolume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
          check('Music', 'musicOn'),
          check('Mute everything', 'muted')),
        h('section', h('h3', 'Theme'), themeGrid),
        h('section', h('h3', 'Graphics'),
          select('Piece colours', 'palette', [['classic', 'Classic'], ['vivid', 'Vivid'], ['pastel', 'Pastel'], ['colorblind', 'Colour-blind safe']]),
          check('Show symbols on pieces', 'symbols'),
          range('Animation speed', 'animSpeed', 0.5, 2, 0.25, (v) => `${v}×`),
          select('Particles', 'particles', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]),
          check('Screen shake', 'screenShake'),
          check('Reduced motion', 'reducedMotion'),
          check('Automatic hints', 'hints'),
          check('Show FPS', 'showFps')),
        h('section', h('h3', 'Keyboard'), h('p.meta', 'Click a key, then press the new key. Backspace clears a binding.'), keyRows,
          h('button.btn.small', { type: 'button', onclick: () => { upd({ keys: JSON.parse(JSON.stringify(DEFAULT_KEYS)) }); renderKeys(); } }, 'Reset keys')),
        h('section', h('h3', 'About'), h('p.meta', `Crish Crash ${this.app.config.version || ''} · all graphics and music are generated live in your browser.`)),
      ],
      buttons: [{ id: 'close', label: 'Done', primary: true }],
      dismiss: 'close',
    });
    this.keyCapture = null;
  }
}

function copyCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.className = src.className;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

export { BONUS_BY_ID };
