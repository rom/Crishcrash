// DOM user interface: screens, HUD, dialogs, toasts, settings, top list.
// All dynamic text goes through textContent (never innerHTML with data).

import { LEVELS, DIFFICULTIES, MENU_LEVEL } from './levels.js';
import { KINDS, BONUSES, BONUS_BY_ID, SPECIALS, PALETTES } from './pieces.js';
import { ACTIONS, DEFAULT_KEYS, THEMES, keyLabel, loadProgress } from './settings.js';
import { bonusIcon, kindIcon, prismIcon } from './sprites.js';
import { formatNumber } from './util.js';
import { api } from './api.js';
import { N_, t, locale, onLang } from './i18n.js';
import { showFlags } from './flags.js';

const pct = (v) => t('{n}%', { n: Math.round(v * 100) });
const num = (v) => v.toLocaleString(locale());
const diffName = (id) => t(DIFFICULTIES.find((d) => d.id === id)?.name || id);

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
    onLang(() => this.refresh());
  }

  /** Shows everything on screen in a new language. */
  refresh() {
    this.renderDifficulties();
    if (this.app.game.board) this.app.game.updateHud();
    for (const m of this.modalStack) m.refresh();
  }

  /** The language flags show on every screen, but not during play. */
  updateFlags() { showFlags(!$('screen-title').hidden || this.modalStack.length > 0); }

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
    this.updateFlags();
  }

  hideTitle() {
    $('screen-title').hidden = true;
    this.updateFlags();
  }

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
    }, t(d.name))));
    const d = DIFFICULTIES.find((x) => x.id === this.settings.difficulty) || DIFFICULTIES[2];
    $('difficulty-desc').textContent = [
      d.lives === 1 ? t('1 life') : t('{n} lives', { n: d.lives }),
      t('{n}% moves', { n: Math.round(d.moves * 100) }),
      d.colors >= 1 ? t('more colours') : d.colors < 0 ? t('fewer colours') : t('standard colours'),
      t('score ×{n}', { n: num(d.score) }),
      d.drain ? t('health drains every move') : '',
      d.hint ? '' : t('no hints'),
    ].filter(Boolean).join(' · ');
  }

  showHud(on) {
    $('hud').hidden = !on;
    $('powerbar').hidden = !on;
    document.body.classList.toggle('playing', on);
    if (on) this.hideTitle();
  }

  // ---- HUD -----------------------------------------------------------------------

  updateHud(s) {
    $('hud-level').textContent = t('Level {n}', { n: s.level + 1 });
    $('hud-level-name').textContent = s.levelName;
    $('hud-diff').textContent = t(s.difficulty.name);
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
    $('hud-mult').textContent = s.mult.turns === 1 ? t('×{x} for 1 move', { x: s.mult.factor }) : t('×{x} for {n} moves', { x: s.mult.factor, n: s.mult.turns });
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
    const box = h(`div.toast.${type}`, icon, h('span', text));
    $('toasts').append(box);
    setTimeout(() => box.classList.add('out'), 2200);
    setTimeout(() => box.remove(), 2700);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }

  bonusToast(id, name, desc) {
    const icon = iconCanvas(bonusIcon(id, 72), 'toast-icon');
    this.toast(`${name}: ${desc}`, 'good', icon);
  }

  // ---- modals --------------------------------------------------------------------

  /**
   * Shows a dialog; resolves with the id of the pressed button. texts()
   * returns the title, body and buttons, and runs again on a new language.
   */
  modal(texts, { cls = '', dismiss = null } = {}) {
    return new Promise((resolve) => {
      const close = (id) => {
        wrap.classList.add('closing');
        setTimeout(() => wrap.remove(), 180);
        this.modalStack = this.modalStack.filter((m) => m !== entry);
        this.updateFlags();
        resolve(id);
      };
      const dlg = h(`div.dialog${cls ? '.' + cls : ''}`, { role: 'dialog', 'aria-modal': 'true' });
      const fill = () => {
        const { title, body, buttons } = texts();
        dlg.setAttribute('aria-label', title);
        dlg.replaceChildren(h('h2', title), h('div.dialog-body', body),
          h('div.dialog-buttons', buttons.map((b) => h(b.primary ? 'button.btn.primary' : 'button.btn', {
            type: 'button',
            onclick: () => { this.app.sfx('click'); close(b.id); },
          }, b.label))));
      };
      const refresh = () => {
        const controls = () => [...dlg.querySelectorAll('button, input, select')];
        const at = controls().indexOf(document.activeElement), top = dlg.scrollTop;
        fill();
        dlg.scrollTop = top;
        controls()[at]?.focus({ preventScroll: true });
      };
      fill();
      const wrap = h('div.modal', dlg);
      if (dismiss) wrap.addEventListener('click', (e) => { if (e.target === wrap) close(dismiss); });
      const entry = { close, dismiss, refresh };
      this.modalStack.push(entry);
      this.updateFlags();
      $('modals').append(wrap);
      setTimeout(() => dlg.querySelector('.dialog-buttons .primary')?.focus(), 50);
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
    await this.modal(() => ({
      title: `${t('Level {n}', { n: index + 1 })}: ${t(level.name)}`,
      body: [
        h('p.story', t(level.story)),
        h('h3', t('Goals')),
        h('ul.goal-list', level.goals.map((g) => h('li', this.describeGoal(g)))),
        h('p.meta', `${t('{n} moves', { n: level.moves })} · ${t('{n} colours', { n: level.kinds.length })} · ${t(level.diff.name)}`),
      ],
      buttons: [{ id: 'go', label: t('Play!'), primary: true }],
    }), { cls: 'intro' });
  }

  describeGoal(g) {
    switch (g.type) {
      case 'score': return t('Score {n} points', { n: formatNumber(g.target) });
      case 'collect': return t('Collect {n} × {name}', { n: g.count, name: t(KINDS[g.kind].name) });
      case 'ice': return t('Break all the ice');
      case 'rocks': return t('Smash all stone blocks (match next to them)');
      case 'cages': return t('Open all cages (match the caged pieces)');
      case 'bombs': return t('Defuse {n} time bombs (match them before they reach 0)', { n: g.count });
      case 'bonus': return t('Collect {n} bonus treats', { n: g.count });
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
    return this.modal(() => ({
      title: last ? t('You conquered the Dragon’s Hoard!') : t('Level Complete!'),
      body: [st, h('p.score-line', t('Level score') + ' ', h('b', formatNumber(levelScore))), h('p.score-line', t('Total score') + ' ', h('b', formatNumber(total)))],
      buttons: last ? [{ id: 'next', label: t('Continue'), primary: true }] : [{ id: 'menu', label: t('End game') }, { id: 'next', label: t('Next level'), primary: true }],
    }), { cls: 'complete' });
  }

  levelFailed({ reason, lives, level, goals }) {
    return this.modal(() => ({
      title: reason === 'health' ? t('Out of health') : t('Out of moves'),
      body: [
        h('p', t('You lost a life on {level}.', { level: t(level.name) }) + ' ' + (lives === 1 ? t('1 life left.') : t('{n} lives left.', { n: lives }))),
        h('ul.goal-list', goals().map((g) => h(g.done ? 'li.done' : 'li', `${g.label}: ${g.done ? t('done') : g.text}`))),
      ],
      buttons: [{ id: 'menu', label: t('End game') }, { id: 'retry', label: t('Try again'), primary: true }],
    }), { cls: 'failed' });
  }

  async gameOver({ victory, score, level, difficulty, seconds, token }) {
    const nameInput = h('input#name-input', {
      type: 'text', maxLength: this.app.config.maxNameLength || 16, value: this.settings.playerName || '',
      autocomplete: 'nickname', spellcheck: false,
    });
    const canSubmit = score > 0;
    const choice = await this.modal(() => {
      nameInput.placeholder = t('Your name');
      return {
        title: victory ? t('Victory!') : t('Game Over'),
        body: [
          h('p.final-score', formatNumber(score)),
          h('p.meta', `${diffName(difficulty)} · ${t('reached level {n}', { n: level })} · ${Math.floor(seconds / 60)}m ${seconds % 60}s`),
          canSubmit ? h('label.name-label', t('Enter the top 10:'), nameInput) : null,
          canSubmit ? h('p.status') : null,
        ],
        buttons: canSubmit ? [{ id: 'skip', label: t('Skip') }, { id: 'submit', label: t('Submit score'), primary: true }] : [{ id: 'ok', label: t('Back to menu'), primary: true }],
      };
    }, { cls: victory ? 'victory' : 'gameover' });
    if (choice !== 'submit') return;
    const name = nameInput.value.trim().slice(0, 32);
    if (!name) return;
    this.app.updateSettings({ playerName: name });
    if (!token) {
      this.toast(t('Server not reachable: score not submitted'), 'warn');
      return;
    }
    try {
      const r = await api.submit({ token, name, score, level, difficulty });
      this.toast(r.rank <= (this.app.config.topN || 10) ? t('You are #{n} in the top list!', { n: r.rank }) : t('Score saved (rank {n})', { n: r.rank }), 'good');
      await this.showScores(difficulty, r.rank);
    } catch (e) {
      this.toast(t('Could not submit score: {error}', { error: t(e.message) }), 'bad');
    }
  }

  // ---- pause -------------------------------------------------------------------

  async togglePause() {
    const g = this.app.game;
    if (g.state !== 'playing') return;
    if (g.paused) { this.closeTopModal(); return; }
    g.paused = true;
    const choice = await this.modal(() => ({
      title: t('Paused'),
      body: [h('p', `${t(g.level.name)} · ${t(g.diff.name)}`)],
      buttons: [
        { id: 'quit', label: t('Quit game') },
        { id: 'restart', label: t('Restart level') },
        { id: 'settings', label: t('Settings') },
        { id: 'resume', label: t('Resume'), primary: true },
      ],
    }), { cls: 'pause', dismiss: 'resume' });
    if (choice === 'settings') {
      await this.showSettings();
      g.paused = false;
      this.togglePause();
      return;
    }
    if (choice === 'restart') {
      const ok = await this.modal(() => ({ title: t('Restart level?'), body: [h('p', t('This costs a life.'))], buttons: [{ id: 'no', label: t('Cancel') }, { id: 'yes', label: t('Restart'), primary: true }] }));
      if (ok === 'yes') {
        g.tw.clear();
        g.paused = false;
        g.lives--;
        if (g.lives <= 0) { g.totalScore += g.levelScore; g.levelScore = 0; await g.gameOver(false); }
        else g.startLevel(g.levelIndex);
        return;
      }
    } else if (choice === 'quit') {
      const ok = await this.modal(() => ({ title: t('Quit game?'), body: [h('p', t('Your score so far can still be entered in the top list.'))], buttons: [{ id: 'no', label: t('Cancel') }, { id: 'yes', label: t('Quit'), primary: true }] }));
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
    this.toast(this.settings.muted ? t('Sound muted') : t('Sound on'), 'info');
  }

  toggleMusic() {
    this.app.updateSettings({ musicOn: !this.settings.musicOn });
    this.toast(this.settings.musicOn ? t('Music on') : t('Music off'), 'info');
  }

  // ---- levels --------------------------------------------------------------------

  async showLevels() {
    const diff = this.settings.difficulty;
    const prog = loadProgress()[diff] || { unlocked: 0, stars: {} };
    let resolveFn;
    const cards = () => LEVELS.map((L, i) => {
      const locked = i > prog.unlocked;
      return h(locked ? 'button.level-card.locked' : 'button.level-card', {
        type: 'button',
        disabled: locked,
        style: { '--c1': L.bg.mid, '--c2': L.bg.bottom },
        onclick: () => { this.app.sfx('click'); resolveFn(i); },
      }, h('span.num', String(i + 1)), h('span.name', t(L.name)), starsEl(prog.stars[i] || 0), locked ? h('span.lock', '🔒︎') : null);
    });
    const p = new Promise((r) => { resolveFn = r; });
    const m = this.modal(() => ({
      title: `${t('Levels')} · ${diffName(diff)}`,
      body: [h('div.level-grid', cards()), h('p.meta', t('Complete a level to unlock the next one. Progress is kept per difficulty.'))],
      buttons: [{ id: 'close', label: t('Close'), primary: true }],
    }), { cls: 'levels', dismiss: 'close' });
    const res = await Promise.race([p, m]);
    if (typeof res === 'number') {
      this.closeTopModal();
      this.app.startGame(diff, res);
    }
  }

  // ---- top list --------------------------------------------------------------------

  async showScores(initial = 'all', highlightRank = 0) {
    let current = initial;
    const table = h('div.score-table');
    const load = async (d) => {
      table.replaceChildren(h('p.meta', t('Loading…')));
      try {
        const r = await api.top(d);
        if (!r.entries.length) { table.replaceChildren(h('p.meta', t('No scores yet. Be the first!'))); return; }
        const rows = r.entries.map((e, i) => h(i + 1 === highlightRank && d === initial ? 'tr.me' : 'tr',
          h('td.rank', i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1)),
          h('td.name', e.name),
          h('td.score', formatNumber(e.score)),
          h('td.lvl', String(e.level)),
          h('td.diff', diffName(e.difficulty)),
          h('td.date', new Date(e.date).toLocaleDateString(locale()))));
        table.replaceChildren(h('table',
          h('thead', h('tr', h('th', '#'), h('th', t('Name')), h('th', t('Score')), h('th', t('Lvl')), h('th', t('Difficulty')), h('th', t('Date')))),
          h('tbody', rows)));
      } catch (e) {
        table.replaceChildren(h('p.meta', t('Top list unavailable: {error}', { error: t(e.message) })));
      }
    };
    const select = (d, tabs) => {
      current = d;
      [...tabs.children].forEach((b) => b.setAttribute('aria-selected', String(b.dataset.d === d)));
      load(d);
    };
    await this.modal(() => {
      const tabs = h('div.tabs', [{ id: 'all', name: N_('All') }, ...DIFFICULTIES].map((d) => h('button.tab', {
        type: 'button', 'data-d': d.id, role: 'tab', onclick: () => { this.app.sfx('click'); select(d.id, tabs); },
      }, t(d.name))));
      select(current, tabs);
      return { title: t('Top 10'), body: [tabs, table], buttons: [{ id: 'close', label: t('Close'), primary: true }] };
    }, { cls: 'scores', dismiss: 'close' });
  }

  // ---- help ------------------------------------------------------------------------

  async showHelp() {
    await this.modal(() => this.helpTexts(), { cls: 'help', dismiss: 'close' });
  }

  helpTexts() {
    const pal = PALETTES[this.settings.palette] || PALETTES.classic;
    const kinds = h('div.icon-grid', KINDS.map((k, i) => h('div.icon-item', iconCanvas(kindIcon(i, 72, pal[i])), h('span', t(k.name)), h('small', t(k.family)))));
    const specials = h('ul.help-list',
      h('li', h('b', t('Match 4 in a line')), ` → ${t(SPECIALS.lineV.name)}/${t(SPECIALS.lineH.name)}: ` + t('clears a whole column or row.')),
      h('li', h('b', t('Match in an L or T shape')), ` → ${t(SPECIALS.bomb.name)}: ` + t('explodes a 3×3 area.')),
      h('li', iconCanvas(prismIcon(40), 'inline-icon'), h('b', t('Match 5 in a line')), ` → ${t(SPECIALS.prism.name)}: ` + t('swap it with any piece to clear that colour.')),
      h('li', h('b', t('Swap two specials')), ' ' + t('for huge combos: crosses, mega-bombs, colour storms and a full board clear (prism + prism).')));
    const obstacles = h('ul.help-list',
      h('li', h('b', t('Ice')), ': ' + t('match pieces on it to crack it. Thick ice needs two hits.')),
      h('li', h('b', t('Stone blocks')), ': ' + t('match next to them or blast them. Granite takes three hits.')),
      h('li', h('b', t('Cages')), ': ' + t('caged pieces cannot move. Match them to open the cage.')),
      h('li', h('b', t('Time bombs')), ': ' + t('the counter drops every move. Match them in time or lose health.')));
    const bonusGrid = h('div.icon-grid.bonuses', BONUSES.map((b) => h(`div.icon-item.cat-${b.cat}`, iconCanvas(bonusIcon(b.id, 72)), h('span', t(b.name)), h('small', t(b.desc)))));
    const k = this.settings.keys;
    const controls = h('ul.help-list',
      h('li', t('Mouse / touch: drag a piece onto a neighbour, or tap two neighbours.')),
      h('li', t('Keyboard: {arrows} move the cursor, {key} selects, then a direction swaps.', { arrows: [k.up, k.left, k.down, k.right].map((c) => keyLabel(c[0])).join(''), key: keyLabel(k.select[0]) })),
      h('li', [[k.hint, t('hint')], [k.hammer, t('hammer')], [k.freeSwap, t('free swap')], [k.shuffle, t('shuffle')], [k.pause, t('pause')], [k.mute, t('mute')]].map(([c, text]) => `${keyLabel(c[0])} ${text}`).join(' · ')));
    return {
      title: t('How to play'),
      body: [
        h('p', t('Swap neighbouring pieces to line up three or more of the same kind. Reach every goal of the level before you run out of moves or health.')),
        h('h3', t('Gems, metals, stones & boulders')), kinds,
        h('h3', t('Special pieces')), specials,
        h('h3', t('Obstacles')), obstacles,
        h('h3', t('Fruits, candy & cookies')),
        h('p.meta', t('Treats drop onto the board now and then. Make a match right next to one (or blast it) to collect it.')),
        bonusGrid,
        h('h3', t('Health, lives & power-ups')),
        h('ul.help-list',
          h('li', t('Health drops from exploding time bombs, invalid swaps (on harder difficulties) and on Super Hard / Insane a little every move. At zero health you lose a life.')),
          h('li', t('Running out of moves also costs a life. With no lives left the game is over.')),
          h('li', t('Hammer smashes any tile, Free swap allows one swap without a match, Shuffle mixes the board.'))),
        h('h3', t('Controls')), controls,
      ],
      buttons: [{ id: 'close', label: t('Got it!'), primary: true }],
    };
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

    const themeGrid = () => h('div.theme-grid', Object.entries(THEMES).map(([id, th]) => h('button.theme-card', {
      type: 'button', 'data-theme-preview': id, 'aria-pressed': String(s.theme === id),
      onclick: (e) => {
        upd({ theme: id });
        this.app.sfx('select');
        [...e.currentTarget.parentElement.children].forEach((c) => c.setAttribute('aria-pressed', String(c === e.currentTarget)));
      },
    }, h('span.swatch', { style: { background: th.accent } }), t(th.name))));

    const keyRows = h('div.keys');
    let capturing = null;
    const renderKeys = () => {
      keyRows.replaceChildren(...ACTIONS.map((a) => h('div.key-row', h('span', t(a.label)), ...[0, 1].map((slot) => h('button.keybtn', {
        type: 'button',
        'data-capturing': String(capturing && capturing.a === a.id && capturing.slot === slot),
        onclick: () => {
          capturing = { a: a.id, slot };
          renderKeys();
        },
      }, capturing && capturing.a === a.id && capturing.slot === slot ? t('press a key…') : keyLabel(this.settings.keys[a.id][slot]))))));
    };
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
      type: 'text', value: s.playerName, maxLength: this.app.config.maxNameLength || 16,
      onchange: (e) => upd({ playerName: e.target.value.trim() }),
    });

    await this.modal(() => {
      renderKeys();
      nameInput.placeholder = t('Player name');
      return {
        title: t('Settings'),
        body: [
          h('section', h('h3', t('Player')), h('label.row', h('span', t('Name')), nameInput)),
          h('section', h('h3', t('Sound')),
            range(t('Music volume'), 'musicVolume', 0, 1, 0.05, pct),
            range(t('Effects volume'), 'sfxVolume', 0, 1, 0.05, pct),
            check(t('Music'), 'musicOn'),
            check(t('Mute everything'), 'muted')),
          h('section', h('h3', t('Theme')), themeGrid()),
          h('section', h('h3', t('Graphics')),
            select(t('Piece colours'), 'palette', [['classic', t('Classic')], ['vivid', t('Vivid')], ['pastel', t('Pastel')], ['colorblind', t('Colour-blind safe')]]),
            check(t('Show symbols on pieces'), 'symbols'),
            range(t('Animation speed'), 'animSpeed', 0.5, 2, 0.25, (v) => `${num(v)}×`),
            select(t('Particles'), 'particles', [['low', t('Low')], ['medium', t('Medium')], ['high', t('High')]]),
            check(t('Screen shake'), 'screenShake'),
            check(t('Reduced motion'), 'reducedMotion'),
            check(t('Automatic hints'), 'hints'),
            check(t('Show FPS'), 'showFps')),
          h('section', h('h3', t('Keyboard')), h('p.meta', t('Click a key, then press the new key. Backspace clears a binding.')), keyRows,
            h('button.btn.small', { type: 'button', onclick: () => { upd({ keys: JSON.parse(JSON.stringify(DEFAULT_KEYS)) }); renderKeys(); } }, t('Reset keys'))),
          h('section', h('h3', t('About')), h('p.meta', `Crish Crash ${this.app.config.version || ''} · ` + t('all graphics and music are generated live in your browser.'))),
        ],
        buttons: [{ id: 'close', label: t('Done'), primary: true }],
      };
    }, { cls: 'settings', dismiss: 'close' });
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
