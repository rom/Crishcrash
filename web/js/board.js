// Pure game board logic (no DOM). Used by the game controller and by the
// node unit tests in test/.
//
// A cell holds a piece object or null. Piece fields:
//   id      unique number
//   type    'normal' | 'rock' | 'bonus'
//   kind    index into KINDS for matchable pieces, -1 otherwise (prism, rock, bonus)
//   special null | 'lineH' | 'lineV' | 'bomb' | 'prism'
//   caged   locked in a cage: cannot move, a match breaks the cage only
//   timer   >0 for time bombs, counts down once per move
//   hp      hit points of rocks
//   bonus   bonus id for bonus pieces
// Render-only fields (rx, ry, scale, alpha, ...) are added by the renderer.

let nextId = 1;

const key = (x, y) => y * 64 + x;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class Board {
  /**
   * @param {object} p   level params from levelParams()
   * @param {() => number} rng
   */
  constructor(p, rng) {
    this.p = p;
    this.rng = rng;
    this.h = p.layout.length;
    this.w = p.layout[0].length;
    this.kinds = p.kinds;
    this.mask = [];
    this.cells = [];
    this.ice = [];
    this.pendingBonuses = [];
    this.bombChance = p.bombChance || 0;
    this.bombTimer = p.bombTimer || 10;
    for (let y = 0; y < this.h; y++) {
      this.mask.push([]);
      this.cells.push([]);
      this.ice.push([]);
      for (let x = 0; x < this.w; x++) {
        const c = p.layout[y][x];
        this.mask[y].push(c !== 'x');
        this.cells[y].push(null);
        this.ice[y].push(c === 'i' ? 1 : c === 'I' ? 2 : 0);
      }
    }
  }

  // ---- basic helpers -------------------------------------------------------

  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  playable(x, y) { return this.inBounds(x, y) && this.mask[y][x]; }
  get(x, y) { return this.playable(x, y) ? this.cells[y][x] : null; }
  set(x, y, p) { this.cells[y][x] = p; }

  static movable(p) { return !!p && p.type !== 'rock' && !p.caged; }
  static matchable(p) { return !!p && p.type === 'normal' && p.kind >= 0; }

  makePiece(kind, extra = {}) {
    return { id: nextId++, type: 'normal', kind, special: null, caged: false, timer: 0, ...extra };
  }
  makeRock(hp) { return { id: nextId++, type: 'rock', kind: -1, special: null, hp, maxHp: hp, caged: false, timer: 0 }; }
  makeBonus(bonus) { return { id: nextId++, type: 'bonus', kind: -1, special: null, bonus, caged: false, timer: 0 }; }

  randomKind() { return this.kinds[Math.floor(this.rng() * this.kinds.length)]; }

  forEachCell(fn) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (this.mask[y][x]) fn(x, y, this.cells[y][x]);
  }

  count(pred) {
    let n = 0;
    this.forEachCell((x, y, p) => { if (pred(p, x, y)) n++; });
    return n;
  }

  iceLeft() { let n = 0; this.forEachCell((x, y) => { n += this.ice[y][x] > 0 ? 1 : 0; }); return n; }
  rocksLeft() { return this.count((p) => p && p.type === 'rock'); }
  cagesLeft() { return this.count((p) => p && p.caged); }
  bonusesOnBoard() { return this.count((p) => p && p.type === 'bonus'); }

  // ---- initial fill ----------------------------------------------------------

  /** Fills the board from the layout without initial matches and with at least one move. */
  fill() {
    for (let attempt = 0; attempt < 100; attempt++) {
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < this.w; x++) {
          if (!this.mask[y][x]) { this.cells[y][x] = null; continue; }
          const c = this.p.layout[y][x];
          if (c === 'r' || c === 'R' || c === 'S') {
            this.cells[y][x] = this.makeRock(c === 'r' ? 1 : c === 'R' ? 2 : 3);
            continue;
          }
          const bad = new Set();
          const l1 = this.get(x - 1, y), l2 = this.get(x - 2, y);
          if (Board.matchable(l1) && Board.matchable(l2) && l1.kind === l2.kind) bad.add(l1.kind);
          const u1 = this.get(x, y - 1), u2 = this.get(x, y - 2);
          if (Board.matchable(u1) && Board.matchable(u2) && u1.kind === u2.kind) bad.add(u1.kind);
          const options = this.kinds.filter((k) => !bad.has(k));
          const kind = options[Math.floor(this.rng() * options.length)];
          this.cells[y][x] = this.makePiece(kind, { caged: c === 'c' });
        }
      }
      if (this.findRuns().length === 0 && this.findMoves().length > 0) return;
    }
  }

  // ---- matching --------------------------------------------------------------

  /** All horizontal and vertical runs of >= 3 equal matchable pieces. */
  findRuns() {
    const runs = [];
    const scan = (outer, inner, at, dir) => {
      for (let o = 0; o < outer; o++) {
        let i = 0;
        while (i < inner) {
          const p = at(o, i);
          if (!Board.matchable(p)) { i++; continue; }
          let j = i + 1;
          while (j < inner) {
            const q = at(o, j);
            if (!Board.matchable(q) || q.kind !== p.kind) break;
            j++;
          }
          if (j - i >= 3) {
            const cells = [];
            for (let k = i; k < j; k++) cells.push(dir === 'h' ? [k, o] : [o, k]);
            runs.push({ dir, kind: p.kind, cells });
          }
          i = j;
        }
      }
    };
    scan(this.h, this.w, (y, x) => this.get(x, y), 'h');
    scan(this.w, this.h, (x, y) => this.get(x, y), 'v');
    return runs;
  }

  /** Groups runs sharing cells (L, T and + shapes) and decides specials. */
  findGroups(swapCells = []) {
    const runs = this.findRuns();
    if (!runs.length) return [];
    const parent = runs.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const owner = new Map();
    runs.forEach((r, i) => {
      for (const [x, y] of r.cells) {
        const k = key(x, y);
        if (owner.has(k)) parent[find(i)] = find(owner.get(k));
        else owner.set(k, i);
      }
    });
    const byRoot = new Map();
    runs.forEach((r, i) => {
      const root = find(i);
      if (!byRoot.has(root)) byRoot.set(root, []);
      byRoot.get(root).push(r);
    });
    const swapKeys = new Set(swapCells.map(([x, y]) => key(x, y)));
    const groups = [];
    for (const rs of byRoot.values()) {
      const cellMap = new Map();
      for (const r of rs) for (const c of r.cells) cellMap.set(key(c[0], c[1]), c);
      const cells = [...cellMap.values()];
      const maxLen = Math.max(...rs.map((r) => r.cells.length));
      const longest = rs.find((r) => r.cells.length === maxLen);
      const hasH = rs.some((r) => r.dir === 'h');
      const hasV = rs.some((r) => r.dir === 'v');
      let special = null;
      if (maxLen >= 5) special = 'prism';
      else if (hasH && hasV) special = 'bomb';
      else if (maxLen === 4) special = longest.dir === 'h' ? 'lineV' : 'lineH';

      let pivot = null;
      if (special) {
        const ok = (c) => { const p = this.get(c[0], c[1]); return p && !p.special && !p.caged; };
        const candidates = [];
        for (const c of cells) if (swapKeys.has(key(c[0], c[1]))) candidates.push(c);
        if (special === 'bomb') {
          // intersection of an h and a v run
          const hk = new Set(rs.filter((r) => r.dir === 'h').flatMap((r) => r.cells.map((c) => key(c[0], c[1]))));
          for (const r of rs) if (r.dir === 'v') for (const c of r.cells) if (hk.has(key(c[0], c[1]))) candidates.push(c);
        }
        candidates.push(longest.cells[Math.floor(longest.cells.length / 2)]);
        candidates.push(...cells);
        pivot = candidates.find(ok) || null;
        if (!pivot) special = null;
      }
      groups.push({ kind: rs[0].kind, cells, size: cells.length, special, pivot });
    }
    return groups;
  }

  /** True if the piece at (x,y) is part of a run. */
  matchAt(x, y) {
    const p = this.get(x, y);
    if (!Board.matchable(p)) return false;
    const same = (xx, yy) => { const q = this.get(xx, yy); return Board.matchable(q) && q.kind === p.kind; };
    let h = 1, v = 1;
    for (let i = x - 1; same(i, y); i--) h++;
    for (let i = x + 1; same(i, y); i++) h++;
    for (let j = y - 1; same(x, j); j--) v++;
    for (let j = y + 1; same(x, j); j++) v++;
    return h >= 3 || v >= 3;
  }

  // ---- swapping ----------------------------------------------------------------

  canSwap(a, b) {
    const [ax, ay] = a, [bx, by] = b;
    if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) return false;
    return Board.movable(this.get(ax, ay)) && Board.movable(this.get(bx, by));
  }

  swap(a, b) {
    const pa = this.cells[a[1]][a[0]];
    this.cells[a[1]][a[0]] = this.cells[b[1]][b[0]];
    this.cells[b[1]][b[0]] = pa;
  }

  /** Whether swapping a and b is a valid (productive) move. */
  isProductiveSwap(a, b) {
    if (!this.canSwap(a, b)) return false;
    const pa = this.get(a[0], a[1]), pb = this.get(b[0], b[1]);
    if (pa.special === 'prism' || pb.special === 'prism') return true;
    if (pa.special && pb.special) return true;
    this.swap(a, b);
    const ok = this.matchAt(a[0], a[1]) || this.matchAt(b[0], b[1]);
    this.swap(a, b);
    return ok;
  }

  /** Lists all productive swaps as [[ax,ay],[bx,by]]. */
  findMoves() {
    const moves = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.isProductiveSwap([x, y], [x + 1, y])) moves.push([[x, y], [x + 1, y]]);
        if (this.isProductiveSwap([x, y], [x, y + 1])) moves.push([[x, y], [x, y + 1]]);
      }
    }
    return moves;
  }

  // ---- clearing ----------------------------------------------------------------

  newEvents() {
    return {
      groups: [], created: [], cleared: [], fired: [], ice: [], rocks: [], cages: [], bonuses: [], defused: [],
      _iceHit: new Set(), _rockHit: new Set(), _cageHit: new Set(), _protected: new Set(), _queue: [],
    };
  }

  /** Clears a cell (match, blast or adjacency effects handled here). */
  hitCell(ev, x, y, by) {
    if (!this.playable(x, y)) return;
    const k = key(x, y);
    if (this.ice[y][x] > 0 && !ev._iceHit.has(k) && by !== 'adjacent') {
      ev._iceHit.add(k);
      this.ice[y][x]--;
      ev.ice.push({ x, y, left: this.ice[y][x] });
    }
    const p = this.cells[y][x];
    if (!p) return;
    if (p.type === 'rock') {
      if (ev._rockHit.has(k) || by === 'match') return;
      ev._rockHit.add(k);
      p.hp--;
      const destroyed = p.hp <= 0;
      if (destroyed) this.cells[y][x] = null;
      ev.rocks.push({ x, y, piece: p, destroyed });
      return;
    }
    if (p.type === 'bonus') {
      this.cells[y][x] = null;
      ev.bonuses.push({ x, y, piece: p });
      return;
    }
    if (by === 'adjacent') return;
    if (p.caged) {
      if (ev._cageHit.has(k)) return;
      ev._cageHit.add(k);
      p.caged = false;
      ev.cages.push({ x, y, piece: p });
      return;
    }
    if (ev._protected.has(k)) return;
    this.cells[y][x] = null;
    ev.cleared.push({ x, y, piece: p, by });
    if (p.timer > 0) ev.defused.push({ x, y, piece: p });
    if (p.special) ev._queue.push({ x, y, special: p.special, kind: p.kind });
  }

  /** Fires a blast. type: row | col | area | color | board */
  fire(ev, blast) {
    const cells = [];
    const add = (x, y) => { if (this.playable(x, y)) cells.push([x, y]); };
    switch (blast.type) {
      case 'row': for (let x = 0; x < this.w; x++) add(x, blast.y); break;
      case 'col': for (let y = 0; y < this.h; y++) add(blast.x, y); break;
      case 'area':
        for (let dy = -blast.r; dy <= blast.r; dy++) for (let dx = -blast.r; dx <= blast.r; dx++) add(blast.x + dx, blast.y + dy);
        break;
      case 'color':
        this.forEachCell((x, y, p) => { if (p && p.kind === blast.kind && p.type === 'normal') add(x, y); });
        break;
      case 'board':
        this.forEachCell((x, y) => add(x, y));
        break;
    }
    ev.fired.push({ ...blast, cells });
    for (const [x, y] of cells) this.hitCell(ev, x, y, 'blast');
  }

  mostCommonKind() {
    const counts = new Map();
    this.forEachCell((x, y, p) => { if (Board.matchable(p)) counts.set(p.kind, (counts.get(p.kind) || 0) + 1); });
    let best = this.kinds[0], n = -1;
    for (const [k, c] of counts) if (c > n) { best = k; n = c; }
    return best;
  }

  /** Runs the chain reaction of queued specials. */
  runQueue(ev) {
    let guard = 0;
    while (ev._queue.length && guard++ < 500) {
      const s = ev._queue.shift();
      switch (s.special) {
        case 'lineH': this.fire(ev, { type: 'row', x: s.x, y: s.y }); break;
        case 'lineV': this.fire(ev, { type: 'col', x: s.x, y: s.y }); break;
        case 'bomb': this.fire(ev, { type: 'area', x: s.x, y: s.y, r: 1 }); break;
        case 'prism': this.fire(ev, { type: 'color', x: s.x, y: s.y, kind: this.mostCommonKind() }); break;
      }
    }
  }

  finish(ev) {
    delete ev._iceHit; delete ev._rockHit; delete ev._cageHit; delete ev._protected; delete ev._queue;
    return ev;
  }

  /**
   * Resolves the current matches. swapCells are the cells of the player's
   * swap (they get priority as special creation spot). Returns null if
   * nothing matched.
   */
  resolveMatches(swapCells = []) {
    const groups = this.findGroups(swapCells);
    if (!groups.length) return null;
    const ev = this.newEvents();
    ev.groups = groups.map((g) => ({ kind: g.kind, size: g.size, cells: g.cells, special: g.special }));
    // create specials first so the pivot survives
    for (const g of groups) {
      if (!g.special || !g.pivot) continue;
      const [x, y] = g.pivot;
      const p = this.cells[y][x];
      ev._protected.add(key(x, y));
      const k = key(x, y);
      if (this.ice[y][x] > 0 && !ev._iceHit.has(k)) {
        ev._iceHit.add(k);
        this.ice[y][x]--;
        ev.ice.push({ x, y, left: this.ice[y][x] });
      }
      p.special = g.special;
      if (g.special === 'prism') p.kind = -1;
      if (p.timer > 0) { ev.defused.push({ x, y, piece: p }); p.timer = 0; }
      ev.created.push({ x, y, piece: p, special: g.special });
    }
    const matched = [];
    for (const g of groups) {
      for (const [x, y] of g.cells) {
        matched.push([x, y]);
        this.hitCell(ev, x, y, 'match');
      }
    }
    // neighbours: rocks crack, bonuses get collected
    for (const [x, y] of matched) {
      for (const [dx, dy] of DIRS) {
        const p = this.get(x + dx, y + dy);
        if (p && (p.type === 'rock' || p.type === 'bonus')) {
          if (p.type === 'rock') {
            const k = key(x + dx, y + dy);
            if (ev._rockHit.has(k)) continue;
            ev._rockHit.add(k);
            p.hp--;
            const destroyed = p.hp <= 0;
            if (destroyed) this.cells[y + dy][x + dx] = null;
            ev.rocks.push({ x: x + dx, y: y + dy, piece: p, destroyed });
          } else {
            this.hitCell(ev, x + dx, y + dy, 'adjacent');
          }
        }
      }
    }
    this.runQueue(ev);
    return this.finish(ev);
  }

  /**
   * Handles special swaps (prism or two specials) after the pieces have been
   * swapped: a is the moved piece's new position, b the other one.
   * Returns events or null if this is not a special combination.
   */
  resolveSpecialSwap(a, b) {
    const pa = this.get(a[0], a[1]), pb = this.get(b[0], b[1]);
    if (!pa || !pb) return null;
    const isP = (p) => p.special === 'prism';
    if (!isP(pa) && !isP(pb) && !(pa.special && pb.special)) return null;
    const ev = this.newEvents();
    const consume = (pos, p) => {
      this.cells[pos[1]][pos[0]] = null;
      ev.cleared.push({ x: pos[0], y: pos[1], piece: p, by: 'combo' });
    };
    if (isP(pa) && isP(pb)) {
      consume(a, pa); consume(b, pb);
      this.fire(ev, { type: 'board', x: b[0], y: b[1] });
    } else if (isP(pa) || isP(pb)) {
      const [pp, ppos, other, opos] = isP(pa) ? [pa, a, pb, b] : [pb, b, pa, a];
      consume(ppos, pp);
      if (other.type === 'bonus' || other.kind < 0) {
        this.fire(ev, { type: 'color', x: ppos[0], y: ppos[1], kind: this.mostCommonKind() });
        if (other.type === 'bonus') this.hitCell(ev, opos[0], opos[1], 'blast');
      } else if (other.special) {
        // every piece of that colour becomes the same kind of special and fires
        const sp = other.special;
        this.forEachCell((x, y, p) => {
          if (Board.matchable(p) && p.kind === other.kind && !p.caged) {
            p.special = sp === 'bomb' ? 'bomb' : this.rng() < 0.5 ? 'lineH' : 'lineV';
            ev.created.push({ x, y, piece: p, special: p.special });
          }
        });
        this.fire(ev, { type: 'color', x: ppos[0], y: ppos[1], kind: other.kind });
      } else {
        this.fire(ev, { type: 'color', x: ppos[0], y: ppos[1], kind: other.kind });
      }
    } else {
      const sa = pa.special, sb = pb.special;
      consume(a, pa); consume(b, pb);
      const lines = (s) => s === 'lineH' || s === 'lineV';
      const [x, y] = b;
      if (lines(sa) && lines(sb)) {
        this.fire(ev, { type: 'row', x, y });
        this.fire(ev, { type: 'col', x, y });
      } else if (sa === 'bomb' && sb === 'bomb') {
        this.fire(ev, { type: 'area', x, y, r: 2 });
      } else {
        for (let d = -1; d <= 1; d++) {
          this.fire(ev, { type: 'row', x, y: y + d });
          this.fire(ev, { type: 'col', x: x + d, y });
        }
      }
    }
    this.runQueue(ev);
    return this.finish(ev);
  }

  /** Destroys a single cell (hammer power-up). */
  smash(x, y) {
    const ev = this.newEvents();
    const p = this.get(x, y);
    if (p && p.caged) p.caged = false; // hammer goes through cages
    if (p && p.type === 'rock') { p.hp = 1; }
    this.hitCell(ev, x, y, 'blast');
    this.runQueue(ev);
    return this.finish(ev);
  }

  /** Fires a blast from outside (bonus effects). */
  blast(b) {
    const ev = this.newEvents();
    this.fire(ev, b);
    this.runQueue(ev);
    return this.finish(ev);
  }

  /** Cracks every rock once and/or melts one ice layer everywhere. */
  crackAll({ rocks = false, ice = false }) {
    const ev = this.newEvents();
    this.forEachCell((x, y, p) => {
      if (ice && this.ice[y][x] > 0) { this.ice[y][x]--; ev.ice.push({ x, y, left: this.ice[y][x] }); }
      if (rocks && p && p.type === 'rock') {
        p.hp--;
        const destroyed = p.hp <= 0;
        if (destroyed) this.cells[y][x] = null;
        ev.rocks.push({ x, y, piece: p, destroyed });
      }
    });
    return this.finish(ev);
  }

  // ---- gravity -----------------------------------------------------------------

  spawnPiece() {
    if (this.pendingBonuses.length) return this.makeBonus(this.pendingBonuses.shift());
    const p = this.makePiece(this.randomKind());
    if (this.bombChance > 0 && this.rng() < this.bombChance) p.timer = this.bombTimer;
    return p;
  }

  isFixed(p) { return !!p && (p.type === 'rock' || p.caged); }

  /**
   * Lets pieces fall (straight, then diagonally around fixed obstacles) and
   * spawns new pieces at the top of each column. Returns a list of
   * { piece, path: [[x,y], ...], spawned } where path starts at the origin.
   */
  applyGravity() {
    const paths = new Map(); // piece id -> record
    const track = (p, fx, fy, tx, ty, spawned = false) => {
      let rec = paths.get(p.id);
      if (!rec) { rec = { piece: p, path: [[fx, fy]], spawned }; paths.set(p.id, rec); }
      rec.path.push([tx, ty]);
    };
    for (let tick = 0; tick < 400; tick++) {
      let moved = false;
      const movedNow = new Set();
      for (let y = this.h - 1; y >= 0; y--) {
        const order = tick % 2 ? [...Array(this.w).keys()].reverse() : [...Array(this.w).keys()];
        for (const x of order) {
          if (!this.mask[y][x] || this.cells[y][x]) continue;
          let sy = y - 1;
          while (sy >= 0 && !this.mask[sy][x]) sy--;
          if (sy < 0) {
            const p = this.spawnPiece();
            this.cells[y][x] = p;
            track(p, x, y - 1, x, y, true);
            movedNow.add(p.id);
            moved = true;
            continue;
          }
          const src = this.cells[sy][x];
          if (src && !this.isFixed(src) && !movedNow.has(src.id)) {
            this.cells[sy][x] = null;
            this.cells[y][x] = src;
            track(src, x, sy, x, y);
            movedNow.add(src.id);
            moved = true;
            continue;
          }
          if (src && !this.isFixed(src)) continue; // will move next tick
          // blocked from above (fixed piece, or an empty cell that itself
          // cannot be refilled): slide in diagonally
          if (!src && !this.blockedAbove(x, sy)) continue;
          const dxs = this.rng() < 0.5 ? [-1, 1] : [1, -1];
          for (const dx of dxs) {
            const nx = x + dx, ny = y - 1;
            if (!this.playable(nx, ny)) continue;
            const q = this.cells[ny][nx];
            if (!q || this.isFixed(q) || movedNow.has(q.id)) continue;
            // only if q cannot fall straight down itself
            if (this.playable(nx, y) && !this.cells[y][nx]) continue;
            this.cells[ny][nx] = null;
            this.cells[y][x] = q;
            track(q, nx, ny, x, y);
            movedNow.add(q.id);
            moved = true;
            break;
          }
        }
      }
      if (!moved) break;
    }
    return [...paths.values()];
  }

  /** True if column x has a fixed piece at or above row y (no straight refill possible). */
  blockedAbove(x, y) {
    for (let yy = y; yy >= 0; yy--) {
      if (!this.mask[yy][x]) continue;
      if (this.isFixed(this.cells[yy][x])) return true;
    }
    return false;
  }

  // ---- time bombs ----------------------------------------------------------------

  /** Decrements time bombs; returns the ones that exploded (removed from board). */
  tickBombs() {
    const exploded = [];
    this.forEachCell((x, y, p) => {
      if (p && p.timer > 0) {
        p.timer--;
        if (p.timer === 0) {
          exploded.push({ x, y, piece: p });
          this.cells[y][x] = null;
        }
      }
    });
    return exploded;
  }

  defuseAll() {
    const out = [];
    this.forEachCell((x, y, p) => { if (p && p.timer > 0) { p.timer = 0; out.push({ x, y, piece: p }); } });
    return out;
  }

  // ---- shuffle -------------------------------------------------------------------

  /** Shuffles movable pieces until there is a move and no ready match. Returns moves for animation. */
  shuffle() {
    const pos = [];
    this.forEachCell((x, y, p) => { if (Board.movable(p)) pos.push([x, y]); });
    const pieces = pos.map(([x, y]) => this.cells[y][x]);
    for (let attempt = 0; attempt < 300; attempt++) {
      const order = pieces.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      pos.forEach(([x, y], i) => { this.cells[y][x] = order[i]; });
      if (attempt > 200) {
        // recolour normal pieces as a last resort
        pos.forEach(([x, y]) => {
          const p = this.cells[y][x];
          if (Board.matchable(p) && !p.special) p.kind = this.randomKind();
        });
      }
      if (this.findRuns().length === 0 && this.findMoves().length > 0) break;
    }
    const moves = [];
    this.forEachCell((x, y, p) => { if (p && Board.movable(p)) moves.push({ piece: p, x, y }); });
    return moves;
  }

  /** Returns a random cell containing a plain matchable piece (or null). */
  randomPlainCell() {
    const list = [];
    this.forEachCell((x, y, p) => { if (Board.matchable(p) && !p.special && !p.caged && !p.timer) list.push([x, y]); });
    return list.length ? list[Math.floor(this.rng() * list.length)] : null;
  }
}
