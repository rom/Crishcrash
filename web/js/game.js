// Game controller: connects board logic, renderer, audio and UI; owns the
// turn flow (swap -> clear -> gravity -> cascades -> bombs -> goals).

import { Board } from './board.js';
import { LEVELS, levelParams, DIFF_BY_ID } from './levels.js';
import { BONUSES, BONUS_BY_ID, KINDS } from './pieces.js';
import { Tweens } from './anim.js';
import { Ease, formatNumber, makeRng, weightedPick } from './util.js';
import { t } from './i18n.js';
import { loadProgress, saveProgress } from './settings.js';
import { api } from './api.js';

const SPECIAL_POINTS = { lineH: 120, lineV: 120, bomb: 200, prism: 400 };

export class Game {
  constructor({ renderer, audio, ui, settings }) {
    this.r = renderer;
    this.audio = audio;
    this.ui = ui;
    this.settings = settings;
    this.tw = new Tweens();
    this.rng = makeRng((Date.now() ^ (Math.random() * 1e9)) >>> 0);
    this.state = 'menu'; // menu | playing | over
    this.busy = false;
    this.paused = false;
    this.mode = null; // null | 'hammer' | 'freeSwap'
    this.board = null;
    this.idle = 0;
    this.hintShown = null;
    this.token = null;
    this.applySettings(settings);
  }

  applySettings(s) {
    this.settings = s;
    this.tw.speed = s.reducedMotion ? 2 : s.animSpeed || 1;
  }

  get diff() { return DIFF_BY_ID[this.difficulty] || DIFF_BY_ID.normal; }

  // ---- game lifecycle --------------------------------------------------------

  newGame(difficulty, startLevel = 0) {
    this.difficulty = difficulty;
    const D = this.diff;
    this.lives = D.lives;
    this.maxHealth = D.health;
    this.totalScore = 0;
    this.powerups = { hammer: 1, freeSwap: 1, shuffle: 1 };
    this.startedAt = Date.now();
    this.token = null;
    api.session(difficulty).then((r) => { this.token = r.token; }).catch(() => { this.token = null; });
    this.startLevel(startLevel);
  }

  startLevel(i) {
    this.tw.clear();
    this.levelIndex = i;
    this.level = levelParams(i, this.difficulty);
    this.board = new Board(this.level, this.rng);
    this.board.fill();
    this.health = this.maxHealth;
    this.shield = false;
    this.levelScore = 0;
    this.moves = this.level.moves;
    this.mult = { factor: 1, turns: 0 };
    this.collected = {};
    this.bombsDefused = 0;
    this.bonusesCollected = 0;
    this.mode = null;
    this.selected = null;
    this.cursor = [Math.floor(this.board.w / 2), Math.floor(this.board.h / 2)];
    this.r.selected = null;
    this.r.cursor = this.cursor;
    this.r.hammerMode = false;
    this.r.setLevel(this.level, this.board);
    this.state = 'playing';
    this.busy = true;
    this.paused = false;
    this.idle = 0;
    this.pendingEffects = [];
    this.audio.playSong(i);
    this.updateHud();
    this.ui.showHud(true);
    // drop the whole board in from above
    const drops = [];
    this.board.forEachCell((x, y, p) => {
      if (!p) return;
      p.rx = x;
      p.ry = y - this.board.h - 1 - Math.random() * 2;
      p.alpha = 1;
      drops.push(this.tw.path(p, [[x, p.ry], [x, y]], 55, { delay: (this.board.h - y) * 30 + x * 15 }));
    });
    Promise.all(drops).then(async () => {
      await this.ui.levelIntro(this.level, this.levelIndex);
      this.audio.jingle('levelstart');
      this.busy = false;
      this.idle = 0;
    });
  }

  quit() {
    this.tw.clear();
    this.state = 'menu';
    this.board = null;
    this.r.board = null;
    this.busy = false;
    this.ui.showHud(false);
  }

  // ---- per frame -------------------------------------------------------------

  update(dt) {
    if (this.paused) return;
    this.tw.update(dt);
    if (this.state !== 'playing' || this.busy) return;
    this.idle += dt;
    const after = this.diff.hint;
    if (this.settings.hints && after > 0 && !this.hintShown && this.idle > after * 1000) this.showHint();
  }

  // ---- input -----------------------------------------------------------------

  canAct() { return this.state === 'playing' && !this.busy && !this.paused; }

  resetIdle() {
    this.idle = 0;
    this.clearHint();
  }

  tap(cell) {
    if (!this.canAct()) return;
    this.resetIdle();
    this.cursor = cell;
    this.r.cursor = cell;
    if (this.mode === 'hammer') { this.useHammer(cell); return; }
    if (this.selected) {
      const [sx, sy] = this.selected;
      if (sx === cell[0] && sy === cell[1]) { this.select(null); return; }
      if (Math.abs(sx - cell[0]) + Math.abs(sy - cell[1]) === 1) {
        const from = this.selected;
        this.select(null);
        this.trySwap(from, cell);
        return;
      }
    }
    const p = this.board.get(cell[0], cell[1]);
    if (Board.movable(p)) {
      this.select(cell);
      this.audio.sfx('select');
    } else {
      this.select(null);
      this.audio.sfx('invalid');
    }
  }

  drag(from, to) {
    if (!this.canAct()) return;
    this.resetIdle();
    if (this.mode === 'hammer') { this.useHammer(from); return; }
    this.select(null);
    if (!this.board.playable(to[0], to[1])) return;
    this.trySwap(from, to);
  }

  select(cell) {
    if (this.selected) {
      const p = this.board.get(this.selected[0], this.selected[1]);
      if (p) p.selected = false;
    }
    this.selected = cell;
    this.r.selected = cell;
    if (cell) {
      const p = this.board.get(cell[0], cell[1]);
      if (p) p.selected = true;
    }
  }

  /** Keyboard actions. Returns true if handled. */
  action(a) {
    if (a === 'mute') { this.ui.toggleMute(); return true; }
    if (a === 'music') { this.ui.toggleMusic(); return true; }
    if (this.state !== 'playing') return false;
    if (a === 'pause') { this.ui.togglePause(); return true; }
    if (!this.canAct()) return true;
    this.r.showCursor = true;
    const dirs = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    if (dirs[a]) {
      const [dx, dy] = dirs[a];
      if (this.selected && this.mode !== 'hammer') {
        const to = [this.selected[0] + dx, this.selected[1] + dy];
        const from = this.selected;
        this.select(null);
        if (this.board.playable(to[0], to[1])) {
          this.cursor = to;
          this.r.cursor = to;
          this.resetIdle();
          this.trySwap(from, to);
        }
        return true;
      }
      let [x, y] = this.cursor;
      for (let i = 0; i < Math.max(this.board.w, this.board.h); i++) {
        x += dx;
        y += dy;
        if (!this.board.inBounds(x, y)) break;
        if (this.board.playable(x, y)) { this.cursor = [x, y]; break; }
      }
      this.r.cursor = this.cursor;
      this.audio.sfx('click');
      return true;
    }
    switch (a) {
      case 'select': this.tap(this.cursor); return true;
      case 'hint': this.resetIdle(); this.showHint(true); return true;
      case 'hammer': this.toggleMode('hammer'); return true;
      case 'freeSwap': this.toggleMode('freeSwap'); return true;
      case 'shuffle': this.useShuffle(); return true;
      default: return false;
    }
  }

  toggleMode(m) {
    if (!this.canAct()) return;
    if (this.mode === m) {
      this.mode = null;
    } else if (this.powerups[m] > 0) {
      this.mode = m;
      this.ui.toast(m === 'hammer' ? t('Hammer ready: pick a tile to smash') : t('Free swap: your next swap needs no match'), 'info');
      this.audio.sfx('select');
    } else {
      this.ui.toast(m === 'hammer' ? t('No hammer charges left') : t('No free swap charges left'), 'warn');
      this.audio.sfx('invalid');
    }
    this.r.hammerMode = this.mode === 'hammer';
    if (this.mode === 'hammer') this.r.showCursor = true;
    this.updateHud();
  }

  // ---- hints -----------------------------------------------------------------

  showHint(force = false) {
    if (!this.board) return;
    const moves = this.board.findMoves();
    if (!moves.length) return;
    // prefer moves creating bigger matches: cheap heuristic, random among first
    const m = moves[Math.floor(this.rng() * Math.min(moves.length, force ? moves.length : 4))];
    this.clearHint();
    this.hintShown = m;
    for (const [x, y] of m) {
      const p = this.board.get(x, y);
      if (p) p.wiggle = true;
    }
  }

  clearHint() {
    if (!this.hintShown || !this.board) { this.hintShown = null; return; }
    for (const [x, y] of this.hintShown) {
      const p = this.board.get(x, y);
      if (p) p.wiggle = false;
    }
    this.board.forEachCell((x, y, p) => { if (p) p.wiggle = false; });
    this.hintShown = null;
  }

  // ---- turn flow ---------------------------------------------------------------

  speedMs(ms) { return ms; }

  async animateSwap(a, b) {
    const pa = this.board.get(a[0], a[1]);
    const pb = this.board.get(b[0], b[1]);
    pa.rx = a[0]; pa.ry = a[1]; pb.rx = b[0]; pb.ry = b[1];
    this.audio.sfx('swap');
    await Promise.all([
      this.tw.to(pa, { rx: b[0], ry: b[1] }, 170, { ease: Ease.inOutQuad }),
      this.tw.to(pb, { rx: a[0], ry: a[1] }, 170, { ease: Ease.inOutQuad }),
    ]);
  }

  async trySwap(a, b) {
    if (!this.canAct()) return;
    if (!this.board.canSwap(a, b)) {
      this.audio.sfx('invalid');
      return;
    }
    this.busy = true;
    this.clearHint();
    await this.animateSwap(a, b);
    this.board.swap(a, b);
    let ev = this.board.resolveSpecialSwap(a, b);
    if (!ev) ev = this.board.resolveMatches([a, b]);
    if (!ev) {
      if (this.mode === 'freeSwap') {
        this.powerups.freeSwap--;
        this.mode = null;
        this.moves--;
        this.r.text(b[0], b[1], t('Free swap!'), '#9ef');
        await this.endTurn();
        return;
      }
      // invalid: swap back and maybe take damage
      await this.animateSwap(b, a);
      this.board.swap(a, b);
      this.syncPositions();
      this.audio.sfx('invalid');
      const pen = this.diff.invalid;
      if (pen > 0) {
        this.damage(pen, t('Invalid move'));
        if (this.health <= 0) { await this.fail('health'); return; }
      }
      this.busy = false;
      return;
    }
    if (this.mode === 'freeSwap') this.mode = null; // a matching swap does not use the charge
    this.moves--;
    this.maybeSpawnBonus();
    await this.playEvents(ev, 0);
    await this.cascade(1);
    await this.endTurn();
  }

  maybeSpawnBonus() {
    const B = this.board;
    if (B.bonusesOnBoard() + B.pendingBonuses.length >= 2) return;
    if (this.rng() >= this.level.bonusChance) return;
    const pickFrom = BONUSES.filter((b) => {
      if (b.id === 'lemon') return B.count((p) => p && p.timer > 0) > 0;
      if (b.id === 'cotton') return B.iceLeft() > 0;
      if (b.id === 'cracker') return B.rocksLeft() > 0;
      return true;
    });
    B.pendingBonuses.push(weightedPick(this.rng, pickFrom, (b) => b.w).id);
  }

  /** Gravity + repeated matching until the board is stable. */
  async cascade(chain) {
    for (let guard = 0; guard < 60; guard++) {
      await this.gravity();
      const ev = this.board.resolveMatches();
      if (!ev) break;
      await this.playEvents(ev, chain++);
    }
    // bonus effects that blast the board
    while (this.pendingEffects.length) {
      const eff = this.pendingEffects.shift();
      const ev = await this.applyBonus(eff);
      if (ev) {
        await this.playEvents(ev, chain);
        await this.cascade(chain + 1);
      }
    }
  }

  async gravity() {
    const recs = this.board.applyGravity();
    if (!recs.length) return;
    // stack newly spawned pieces above their spawn cell
    const stackCount = new Map();
    const spawned = recs.filter((r) => r.spawned).sort((a, b) => b.path[b.path.length - 1][1] - a.path[a.path.length - 1][1]);
    for (const r of spawned) {
      const x = r.path[1][0];
      const k = (stackCount.get(x) || 0) + 1;
      stackCount.set(x, k);
      r.path[0] = [x, r.path[1][1] - k];
      r.piece.alpha = 1;
    }
    const anims = recs.map((r) => {
      const p = r.piece;
      p.rx = r.path[0][0];
      p.ry = r.path[0][1];
      // merge collinear steps so the movement looks smooth
      const pts = [r.path[0]];
      for (let i = 1; i < r.path.length; i++) {
        const prev = pts[pts.length - 1];
        const next = r.path[i];
        if (pts.length >= 2) {
          const pp = pts[pts.length - 2];
          if (prev[0] - pp[0] === next[0] - prev[0] && prev[1] - pp[1] === next[1] - prev[1]) { pts[pts.length - 1] = next; continue; }
        }
        pts.push(next);
      }
      return this.tw.path(p, pts, 62);
    });
    await Promise.all(anims);
    this.syncPositions();
  }

  syncPositions() {
    this.board.forEachCell((x, y, p) => {
      if (p) { p.rx = x; p.ry = y; p.scale = 1; p.alpha = 1; p.rot = 0; }
    });
  }

  addScore(pts, x, y, color) {
    const v = Math.round(pts * this.diff.score * this.mult.factor);
    this.levelScore += v;
    if (x !== undefined) this.r.text(x, y, `+${v}`, color || '#ffe066');
    return v;
  }

  /** Animates and scores one set of board events. */
  async playEvents(ev, chain) {
    const R = this.r;
    const waits = [];
    const chainMult = 1 + chain * 0.5;

    if (chain > 0) {
      const words = ['', 'Nice!', 'Sweet!', 'Brilliant!', 'Dazzling!', 'Gemtastic!', 'Unstoppable!', 'LEGENDARY!'];
      const w = words[Math.min(words.length - 1, chain)];
      if (w) R.bigText(w, ['#7cf', '#9f7', '#fd5', '#f8c', '#f95', '#f55', '#fff'][Math.min(6, chain - 1)]);
    }
    // groups: score and sound
    for (const g of ev.groups) {
      const mid = g.cells[Math.floor(g.cells.length / 2)];
      this.addScore(g.size * 60 * chainMult, mid[0], mid[1], R.colorOf(g.kind));
      if (g.size >= 4) R.shakeIt(4);
    }
    if (ev.groups.length) this.audio.sfx('match', { chain });
    // created specials
    for (const c of ev.created) {
      const p = c.piece;
      p.flash = 1;
      p.scale = 1.5;
      waits.push(this.tw.to(p, { scale: 1, flash: 0 }, 400, { ease: Ease.outBack }));
      R.ring(c.x, c.y, '#ffffff', 1.5);
      R.burst(c.x, c.y, '#ffffff', 10, { type: 'star' });
      this.addScore(SPECIAL_POINTS[c.special] || 100);
    }
    if (ev.created.length) this.audio.sfx('special');
    // blasts
    let blasted = false;
    for (const f of ev.fired) {
      blasted = true;
      if (f.type === 'row') { R.beam('row', f.y, '#9fe8ff'); this.audio.sfx('line'); R.shakeIt(6); }
      else if (f.type === 'col') { R.beam('col', f.x, '#9fe8ff'); this.audio.sfx('line'); R.shakeIt(6); }
      else if (f.type === 'area') {
        R.ring(f.x, f.y, '#ffb347', f.r + 1.5);
        R.burst(f.x, f.y, '#ffb347', 30, { speed: 2 });
        R.flashIt(0.25, '#ffd9a0');
        R.shakeIt(12 + f.r * 4);
        this.audio.sfx('bomb');
      } else if (f.type === 'color' || f.type === 'board') {
        R.flashIt(0.45);
        R.shakeIt(10);
        this.audio.sfx('prism');
        for (const [x, y] of f.cells) R.ring(x, y, f.kind >= 0 ? R.colorOf(f.kind) : '#ffffff', 0.9);
      }
    }
    // cleared pieces fly apart
    for (const c of ev.cleared) {
      const p = c.piece;
      p.gx = c.x;
      p.gy = c.y;
      p.rx = c.x;
      p.ry = c.y;
      p.selected = false;
      R.ghosts.push(p);
      const color = R.colorOf(p.kind);
      R.burst(c.x, c.y, color, c.by === 'match' ? 12 : 8);
      if (p.kind >= 0) this.collected[p.kind] = (this.collected[p.kind] || 0) + 1;
      if (c.by !== 'match') this.addScore(40 * chainMult);
      const rot = (Math.random() - 0.5) * 1.2;
      waits.push(this.tw.to(p, { scale: 1.3, flash: 1 }, 90).then(() =>
        this.tw.to(p, { scale: 0, alpha: 0, rot }, 230, { ease: Ease.inBack })).then(() => {
        const i = R.ghosts.indexOf(p);
        if (i >= 0) R.ghosts.splice(i, 1);
      }));
    }
    // obstacles
    if (ev.ice.length) this.audio.sfx('ice');
    for (const i of ev.ice) {
      R.burst(i.x, i.y, '#d6f4ff', 10, { type: 'shard', size: 1.2 });
      this.addScore(50);
    }
    for (const rk of ev.rocks) {
      R.burst(rk.x, rk.y, '#9a9ea8', rk.destroyed ? 18 : 8, { type: 'shard', size: 1.4 });
      this.addScore(rk.destroyed ? 150 : 80, rk.x, rk.y, '#ccc');
      R.shakeIt(rk.destroyed ? 6 : 3);
      if (rk.destroyed) {
        const p = rk.piece;
        p.gx = rk.x; p.gy = rk.y; p.rx = rk.x; p.ry = rk.y;
        R.ghosts.push(p);
        waits.push(this.tw.to(p, { scale: 0, alpha: 0 }, 250, { ease: Ease.inQuad }).then(() => {
          const i = R.ghosts.indexOf(p);
          if (i >= 0) R.ghosts.splice(i, 1);
        }));
      } else {
        rk.piece.scale = 0.85;
        waits.push(this.tw.to(rk.piece, { scale: 1 }, 300, { ease: Ease.outElastic }));
      }
    }
    if (ev.rocks.length) this.audio.sfx('rock');
    for (const c of ev.cages) {
      R.burst(c.x, c.y, '#c9d1db', 14, { type: 'shard' });
      this.addScore(100, c.x, c.y, '#dde');
    }
    if (ev.cages.length) this.audio.sfx('cage');
    for (const d of ev.defused) {
      this.bombsDefused++;
      this.addScore(250, d.x, d.y, '#7f7');
      R.text(d.x, d.y + 0.4, t('Defused!'), '#7f7', 0.7);
    }
    if (ev.defused.length) this.audio.sfx('defuse');
    // bonuses: fly up and queue their effect
    for (const b of ev.bonuses) {
      const p = b.piece;
      p.gx = b.x; p.gy = b.y; p.rx = b.x; p.ry = b.y;
      R.ghosts.push(p);
      this.bonusesCollected++;
      R.burst(b.x, b.y, '#fff6b0', 24, { type: 'star', speed: 1.4 });
      R.ring(b.x, b.y, '#fff6b0', 1.8);
      this.audio.sfx('bonus');
      waits.push(this.tw.to(p, { scale: 1.8, ry: b.y - 1.2 }, 350, { ease: Ease.outBack })
        .then(() => this.tw.to(p, { alpha: 0, scale: 2.4 }, 250))
        .then(() => {
          const i = R.ghosts.indexOf(p);
          if (i >= 0) R.ghosts.splice(i, 1);
        }));
      this.pendingEffects.push({ id: p.bonus, x: b.x, y: b.y });
    }
    this.updateHud();
    await Promise.all(waits);
    if (blasted) await this.tw.wait(60);
  }

  damage(amount, reason) {
    const v = Math.round(amount * this.diff.damage);
    if (v <= 0) return;
    if (this.shield) {
      this.shield = false;
      this.ui.toast(t('Shield absorbed the damage!'), 'good');
      this.audio.sfx('shield');
      this.updateHud();
      return;
    }
    this.health = Math.max(0, this.health - v);
    this.r.flashIt(0.35, '#ff0000');
    this.r.shakeIt(10);
    this.audio.sfx('damage');
    this.ui.damageFlash(`-${v} ${reason}`);
    this.updateHud();
  }

  heal(n) {
    this.health = Math.min(this.maxHealth, this.health + n);
    this.audio.sfx('heal');
  }

  async endTurn() {
    // time bombs
    const exploded = this.board.tickBombs();
    let ticking = false;
    this.board.forEachCell((x, y, p) => { if (p && p.timer > 0 && p.timer <= 3) ticking = true; });
    if (ticking) this.audio.sfx('tick');
    if (exploded.length) {
      for (const e of exploded) {
        const p = e.piece;
        p.gx = e.x; p.gy = e.y; p.rx = e.x; p.ry = e.y;
        this.r.ghosts.push(p);
        this.r.ring(e.x, e.y, '#ff3b30', 3);
        this.r.burst(e.x, e.y, '#ff6a00', 40, { speed: 2.5 });
        this.tw.to(p, { scale: 2, alpha: 0 }, 300).then(() => {
          const i = this.r.ghosts.indexOf(p);
          if (i >= 0) this.r.ghosts.splice(i, 1);
        });
      }
      this.audio.sfx('explode');
      this.r.flashIt(0.6, '#ff4000');
      this.r.shakeIt(20);
      this.damage(25 * exploded.length, exploded.length > 1 ? t('{n} bombs exploded', { n: exploded.length }) : t('A bomb exploded'));
      await this.tw.wait(350);
      await this.cascade(1);
    }
    if (this.diff.drain > 0) {
      this.health = Math.max(0, this.health - this.diff.drain);
    }
    if (this.mult.turns > 0 && --this.mult.turns === 0) {
      this.mult.factor = 1;
      this.ui.toast(t('Score multiplier ended'), 'info');
    }
    this.updateHud();

    if (this.goalsDone()) { await this.win(); return; }
    if (this.health <= 0) { await this.fail('health'); return; }
    if (this.moves <= 0) { await this.fail('moves'); return; }

    if (this.board.findMoves().length === 0) {
      this.r.bigText(t('No moves - shuffling!'), '#9cf');
      await this.tw.wait(500);
      await this.doShuffle();
    }
    this.busy = false;
    this.idle = 0;
  }

  async doShuffle() {
    this.audio.sfx('shuffle');
    const pieces = [];
    this.board.forEachCell((x, y, p) => { if (p && Board.movable(p)) pieces.push([p, x, y]); });
    // gather to the centre, then deal out
    const cx = (this.board.w - 1) / 2, cy = (this.board.h - 1) / 2;
    await Promise.all(pieces.map(([p]) => this.tw.to(p, { rx: cx, ry: cy, scale: 0.6 }, 300, { ease: Ease.inQuad })));
    const moves = this.board.shuffle();
    await Promise.all(moves.map((m, i) => this.tw.to(m.piece, { rx: m.x, ry: m.y, scale: 1 }, 380, { ease: Ease.outBack, delay: i * 6 })));
    this.syncPositions();
  }

  // ---- power-ups ---------------------------------------------------------------

  async useHammer(cell) {
    if (this.powerups.hammer <= 0) return;
    const p = this.board.get(cell[0], cell[1]);
    if (!p && this.board.ice[cell[1]][cell[0]] === 0) return;
    this.busy = true;
    this.mode = null;
    this.r.hammerMode = false;
    this.powerups.hammer--;
    this.audio.sfx('hammer');
    this.r.shakeIt(10);
    this.r.ring(cell[0], cell[1], '#ff5555', 1.2);
    const ev = this.board.smash(cell[0], cell[1]);
    await this.playEvents(ev, 0);
    await this.cascade(1);
    this.updateHud();
    if (this.goalsDone()) { await this.win(); return; }
    if (this.board.findMoves().length === 0) await this.doShuffle();
    this.busy = false;
  }

  async useShuffle() {
    if (!this.canAct()) return;
    if (this.powerups.shuffle <= 0) {
      this.ui.toast(t('No shuffle charges left'), 'warn');
      this.audio.sfx('invalid');
      return;
    }
    this.busy = true;
    this.powerups.shuffle--;
    this.updateHud();
    await this.doShuffle();
    this.busy = false;
  }

  // ---- bonuses -----------------------------------------------------------------

  async applyBonus(eff) {
    const id = eff.id === 'fortune'
      ? ['cherry', 'banana', 'apple', 'lollipop', 'gummy', 'jellybean', 'macaron', 'grapes', 'cookie'][Math.floor(this.rng() * 9)]
      : eff.id;
    const info = BONUS_BY_ID[eff.id];
    const R = this.r;
    let msg = t(info.desc);
    let ev = null;
    switch (id) {
      case 'cherry': this.addScore(300, eff.x, eff.y); break;
      case 'strawberry': this.addScore(600, eff.x, eff.y); break;
      case 'apple': this.heal(20); break;
      case 'banana': this.moves += 3; this.audio.sfx('coin'); break;
      case 'grapes': this.mult = { factor: Math.max(2, this.mult.factor), turns: 3 }; break;
      case 'watermelon': {
        this.addScore(1000, eff.x, eff.y);
        ev = this.board.blast({ type: 'row', x: eff.x, y: Math.min(this.board.h - 1, eff.y) });
        break;
      }
      case 'orange': this.moves += 2; this.heal(10); break;
      case 'pineapple': this.powerups.shuffle++; this.addScore(200, eff.x, eff.y); break;
      case 'lemon': {
        const d = this.board.defuseAll();
        this.bombsDefused += d.length;
        for (const b of d) R.text(b.x, b.y, t('Defused!'), '#7f7', 0.7);
        this.audio.sfx('defuse');
        break;
      }
      case 'lollipop': this.powerups.hammer++; break;
      case 'candycane': ev = this.board.blast({ type: 'col', x: eff.x, y: eff.y }); break;
      case 'gummy': {
        for (let i = 0; i < 3; i++) {
          const c = this.board.randomPlainCell();
          if (!c) break;
          const p = this.board.get(c[0], c[1]);
          p.special = this.rng() < 0.5 ? 'lineH' : 'lineV';
          p.flash = 1;
          this.tw.to(p, { flash: 0 }, 500);
          R.ring(c[0], c[1], '#4f4', 1.2);
        }
        this.audio.sfx('special');
        break;
      }
      case 'chocolate': {
        const c = this.board.randomPlainCell();
        if (c) {
          const p = this.board.get(c[0], c[1]);
          p.special = 'bomb';
          p.flash = 1;
          this.tw.to(p, { flash: 0 }, 500);
          R.ring(c[0], c[1], '#a0522d', 1.4);
        }
        this.audio.sfx('special');
        break;
      }
      case 'swirl': {
        const c = this.board.randomPlainCell();
        if (c) {
          const p = this.board.get(c[0], c[1]);
          p.special = 'prism';
          p.kind = -1;
          R.ring(c[0], c[1], '#ffffff', 2);
        }
        this.audio.sfx('special');
        break;
      }
      case 'jellybean': this.powerups.freeSwap++; break;
      case 'cotton': ev = this.board.crackAll({ ice: true }); break;
      case 'cracker': ev = this.board.crackAll({ rocks: true }); break;
      case 'cookie': this.lives++; this.audio.sfx('life'); break;
      case 'golden': this.lives++; this.heal(50); this.audio.sfx('life'); break;
      case 'macaron': this.shield = true; this.audio.sfx('shield'); break;
      case 'gingerbread': this.moves += 5; this.audio.sfx('coin'); break;
      case 'donut': this.heal(this.maxHealth); break;
      case 'starcookie': this.mult = { factor: 3, turns: 2 }; break;
      default: break;
    }
    if (eff.id === 'fortune') msg = t('Fortune: {text}', { text: t(BONUS_BY_ID[id].desc) });
    this.ui.bonusToast(eff.id, t(info.name), msg);
    this.updateHud();
    await this.tw.wait(250);
    return ev && (ev.cleared.length || ev.ice.length || ev.rocks.length || ev.bonuses.length) ? ev : null;
  }

  // ---- goals -------------------------------------------------------------------

  goalStatus() {
    const B = this.board;
    return this.level.goals.map((g) => {
      switch (g.type) {
        case 'score': return { g, done: this.levelScore >= g.target, text: `${formatNumber(Math.min(this.levelScore, g.target))} / ${formatNumber(g.target)}`, label: t('Score') };
        case 'collect': {
          const n = this.collected[g.kind] || 0;
          return { g, done: n >= g.count, text: `${Math.min(n, g.count)} / ${g.count}`, label: t(KINDS[g.kind].name), kind: g.kind };
        }
        case 'ice': { const n = B.iceLeft(); return { g, done: n === 0, text: n ? t('{n} left', { n }) : t('done'), label: t('Ice') }; }
        case 'rocks': { const n = B.rocksLeft(); return { g, done: n === 0, text: n ? t('{n} left', { n }) : t('done'), label: t('Stone blocks') }; }
        case 'cages': { const n = B.cagesLeft(); return { g, done: n === 0, text: n ? t('{n} left', { n }) : t('done'), label: t('Cages') }; }
        case 'bombs': return { g, done: this.bombsDefused >= g.count, text: `${Math.min(this.bombsDefused, g.count)} / ${g.count}`, label: t('Defuse bombs') };
        case 'bonus': return { g, done: this.bonusesCollected >= g.count, text: `${Math.min(this.bonusesCollected, g.count)} / ${g.count}`, label: t('Bonus treats') };
        default: return { g, done: true, text: '', label: g.type };
      }
    });
  }

  goalsDone() { return this.goalStatus().every((s) => s.done); }

  starsFor(score) {
    const s = this.level.stars;
    return score >= s[2] ? 3 : score >= s[1] ? 2 : score >= s[0] ? 1 : 0;
  }

  updateHud() {
    if (!this.board) return;
    this.ui.updateHud({
      level: this.levelIndex,
      levelName: t(this.level.name),
      difficulty: this.diff,
      score: this.totalScore + this.levelScore,
      levelScore: this.levelScore,
      stars: this.level.stars,
      moves: this.moves,
      lives: this.lives,
      health: this.health,
      maxHealth: this.maxHealth,
      shield: this.shield,
      mult: this.mult,
      powerups: this.powerups,
      mode: this.mode,
      goals: this.goalStatus(),
    });
  }

  // ---- end of level ------------------------------------------------------------

  async win() {
    this.busy = true;
    this.select(null);
    this.audio.stopSong();
    this.audio.jingle('victory');
    this.r.bigText(t('Level Complete!'), '#ffd84d');
    this.r.confetti(140);
    await this.tw.wait(900);
    // remaining moves turn into blasters
    let n = 0;
    while (this.moves > 0 && n < 12) {
      const c = this.board.randomPlainCell();
      if (!c) break;
      this.moves--;
      n++;
      const p = this.board.get(c[0], c[1]);
      p.special = this.rng() < 0.5 ? 'lineH' : 'lineV';
      p.flash = 1;
      this.addScore(250, c[0], c[1], '#fff');
      this.audio.sfx('coin');
      this.updateHud();
      await this.tw.wait(120);
      const ev = this.board.smash(c[0], c[1]);
      await this.playEvents(ev, 0);
      await this.gravity();
    }
    if (this.moves > 0) {
      this.addScore(this.moves * 500);
      this.moves = 0;
    }
    await this.cascade(1);
    this.updateHud();
    const levelScore = this.levelScore;
    const stars = this.starsFor(levelScore);
    this.totalScore += levelScore;
    this.levelScore = 0;
    const progress = loadProgress();
    const key = this.difficulty;
    progress[key] = progress[key] || { unlocked: 0, stars: {} };
    progress[key].unlocked = Math.max(progress[key].unlocked, Math.min(LEVELS.length - 1, this.levelIndex + 1));
    progress[key].stars[this.levelIndex] = Math.max(progress[key].stars[this.levelIndex] || 0, stars);
    saveProgress(progress);
    const last = this.levelIndex >= LEVELS.length - 1;
    const choice = await this.ui.levelComplete({
      level: this.level, stars, levelScore, total: this.totalScore, last,
    }, (i) => this.audio.sfx('star', { n: i }));
    if (last) {
      this.r.confetti(250);
      await this.gameOver(true);
    } else if (choice === 'next') {
      this.startLevel(this.levelIndex + 1);
    } else {
      await this.gameOver(false, true);
    }
  }

  async fail(reason) {
    this.busy = true;
    this.select(null);
    this.lives--;
    this.audio.stopSong();
    this.audio.jingle(this.lives > 0 ? 'defeat' : 'gameover');
    this.r.bigText(reason === 'health' ? t('Out of health!') : t('Out of moves!'), '#ff6b6b');
    this.updateHud();
    await this.tw.wait(1200);
    if (this.lives > 0) {
      const choice = await this.ui.levelFailed({ reason, lives: this.lives, level: this.level, goals: () => this.goalStatus() });
      if (choice === 'retry') this.startLevel(this.levelIndex);
      else await this.gameOver(false, true);
    } else {
      this.totalScore += this.levelScore;
      this.levelScore = 0;
      await this.gameOver(false);
    }
  }

  async gameOver(victory, quitting = false) {
    this.state = 'over';
    const score = this.totalScore + (quitting ? this.levelScore : 0);
    const seconds = Math.round((Date.now() - this.startedAt) / 1000);
    await this.ui.gameOver({
      victory,
      score,
      level: this.levelIndex + 1,
      difficulty: this.difficulty,
      seconds,
      token: this.token,
    });
    this.quit();
    this.ui.showTitle();
  }
}
