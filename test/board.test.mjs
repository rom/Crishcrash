// Unit tests for the pure board logic: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { Board } from '../web/js/board.js';
import { LEVELS, DIFFICULTIES, levelParams } from '../web/js/levels.js';
import { makeRng } from '../web/js/util.js';

function boardFrom(rows, extra = {}) {
  // rows: strings of digits (kind), '.' empty, 'R' rock, 'x' hole
  const layout = rows.map((r) => r.replace(/[0-9.R]/g, '.').replace(/x/g, 'x'));
  const b = new Board({ layout, kinds: [0, 1, 2, 3, 4], bombChance: 0, ...extra }, makeRng(1));
  rows.forEach((r, y) => [...r].forEach((c, x) => {
    if (c === 'x' || c === '.') return;
    b.cells[y][x] = c === 'R' ? b.makeRock(1) : b.makePiece(+c);
  }));
  return b;
}

test('all levels are rectangular and fill without matches', () => {
  assert.ok(LEVELS.length >= 10);
  for (let i = 0; i < LEVELS.length; i++) {
    for (const d of DIFFICULTIES) {
      const p = levelParams(i, d.id);
      const w = p.layout[0].length;
      for (const row of p.layout) assert.equal(row.length, w, `${p.name} row width`);
      const b = new Board(p, makeRng(i * 7 + 3));
      b.fill();
      assert.equal(b.findRuns().length, 0, `${p.name} initial matches`);
      assert.ok(b.findMoves().length > 0, `${p.name} has moves`);
    }
  }
});

test('finds horizontal and vertical runs', () => {
  const b = boardFrom(['0001', '1230', '1340', '1420']);
  const runs = b.findRuns();
  assert.equal(runs.length, 3);
  assert.equal(runs.filter((r) => r.dir === 'h').length, 1);
});

test('match of four creates a line special', () => {
  const b = boardFrom(['00001', '12312', '23123']);
  const ev = b.resolveMatches([[1, 0]]);
  assert.equal(ev.created.length, 1);
  assert.equal(ev.created[0].special, 'lineV');
  assert.equal(ev.cleared.length, 3);
});

test('L shape creates a bomb, five creates a prism', () => {
  const b = boardFrom(['0001', '0123', '0234']);
  b.cells[0][2].kind = 0; b.cells[0][1].kind = 0;
  const ev = b.resolveMatches();
  assert.equal(ev.created[0].special, 'bomb');
  const c = boardFrom(['00000', '12341']);
  const ev2 = c.resolveMatches();
  assert.equal(ev2.created[0].special, 'prism');
});

test('special chain reaction clears row', () => {
  const b = boardFrom(['0001', '2343', '1212']);
  b.cells[0][1].special = 'lineH';
  b.cells[0][3] = b.makePiece(1, { special: 'lineV' });
  const ev = b.resolveMatches();
  // row 0 fully cleared, column 1 fired by chain
  assert.ok(ev.fired.some((f) => f.type === 'row'));
  assert.ok(ev.fired.some((f) => f.type === 'col'));
});

test('rocks crack next to matches and bonuses get collected', () => {
  const b = boardFrom(['000', 'R12', '312']);
  b.cells[2][0] = b.makeBonus('cherry');
  const ev = b.resolveMatches();
  assert.equal(ev.rocks.length, 1);
  assert.ok(ev.rocks[0].destroyed);
  const ev2 = b.resolveMatches();
  assert.equal(ev2, null);
});

test('gravity fills every playable cell, also below rocks', () => {
  const b = boardFrom(['.0.1', '1R.2', '..x.', '3...']);
  const moves = b.applyGravity();
  assert.ok(moves.length > 0);
  b.forEachCell((x, y, p) => assert.ok(p, `cell ${x},${y} filled`));
});

test('prism swap clears a colour', () => {
  const b = boardFrom(['0120', '1201', '2012']);
  b.cells[0][0] = b.makePiece(-1, { special: 'prism' });
  const ev = b.resolveSpecialSwap([0, 0], [1, 0]);
  assert.ok(ev.cleared.filter((c) => c.piece.kind === 1).length === 4);
});

test('caged piece: match breaks cage only', () => {
  const b = boardFrom(['000', '123']);
  b.cells[0][1].caged = true;
  const ev = b.resolveMatches();
  assert.equal(ev.cages.length, 1);
  assert.ok(b.cells[0][1]);
  assert.equal(ev.cleared.length, 2);
});

test('time bombs tick and explode', () => {
  const b = boardFrom(['01', '10']);
  b.cells[0][0].timer = 2;
  assert.equal(b.tickBombs().length, 0);
  assert.equal(b.tickBombs().length, 1);
  assert.equal(b.cells[0][0], null);
});

test('shuffle leaves a move and no match', () => {
  const p = levelParams(0, 'normal');
  const b = new Board(p, makeRng(5));
  b.fill();
  b.shuffle();
  assert.equal(b.findRuns().length, 0);
  assert.ok(b.findMoves().length > 0);
});
