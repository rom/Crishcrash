// Level and difficulty definitions.
//
// Layout legend (one character per cell):
//   .  normal cell          x  hole (no cell)
//   i  ice (1 layer)        I  thick ice (2 layers)
//   r  stone block (1 hit)  R  stone block (2 hits)  S  granite block (3 hits)
//   c  piece locked in a metal cage

import { N_ } from './i18n.js';

export const DIFFICULTIES = [
  {
    id: 'super-easy', name: N_('Super Easy'), colors: -2, moves: 1.6, target: 0.55, bonus: 0.16,
    damage: 0.25, lives: 5, score: 0.5, bombTimer: 6, bombChance: -1, hint: 3, drain: 0, invalid: 0, health: 100,
  },
  {
    id: 'easy', name: N_('Easy'), colors: -1, moves: 1.3, target: 0.8, bonus: 0.12,
    damage: 0.5, lives: 4, score: 0.75, bombTimer: 3, bombChance: -0.5, hint: 5, drain: 0, invalid: 0, health: 100,
  },
  {
    id: 'normal', name: N_('Normal'), colors: 0, moves: 1.0, target: 1.0, bonus: 0.09,
    damage: 1, lives: 3, score: 1, bombTimer: 0, bombChance: 0, hint: 8, drain: 0, invalid: 3, health: 100,
  },
  {
    id: 'hard', name: N_('Hard'), colors: 0, moves: 0.85, target: 1.15, bonus: 0.07,
    damage: 1.25, lives: 3, score: 1.25, bombTimer: -1, bombChance: 0.004, hint: 12, drain: 0, invalid: 5, health: 100,
  },
  {
    id: 'super-hard', name: N_('Super Hard'), colors: 1, moves: 0.75, target: 1.3, bonus: 0.055,
    damage: 1.6, lives: 2, score: 1.6, bombTimer: -2, bombChance: 0.008, hint: 20, drain: 1, invalid: 8, health: 100,
  },
  {
    id: 'insane', name: N_('Insane'), colors: 1, moves: 0.65, target: 1.5, bonus: 0.045,
    damage: 2, lives: 1, score: 2.2, bombTimer: -3, bombChance: 0.012, hint: 0, drain: 2, invalid: 12, health: 80,
  },
];

export const DIFF_BY_ID = Object.fromEntries(DIFFICULTIES.map((d) => [d.id, d]));

const full = (w, h) => Array.from({ length: h }, () => '.'.repeat(w));

export const LEVELS = [
  {
    name: N_('Crystal Meadow'),
    story: N_('Sunlight dances on fresh gems. Line them up and learn the ropes.'),
    kinds: [0, 3, 5, 2, 6, 4, 1, 7], colors: 5, moves: 24,
    layout: full(8, 8),
    goals: [{ type: 'score', target: 5000 }],
    stars: [5000, 9000, 14000],
    bombs: { chance: 0, timer: 12 },
    bg: { top: '#1b3b6f', mid: '#3a7bd5', bottom: '#9be7c4', particle: 'sparkle', glow: '#bff7ff' },
  },
  {
    name: N_('Ruby Caverns'),
    story: N_('Rubies glitter beneath sheets of ice. Match on the ice to crack it.'),
    kinds: [0, 1, 2, 3, 5, 6, 4, 7], colors: 5, moves: 26,
    layout: ['........', '........', '..iiii..', '..iIIi..', '..iIIi..', '..iiii..', '........', '........'],
    goals: [{ type: 'ice' }, { type: 'score', target: 6000 }],
    stars: [6000, 11000, 16000],
    bombs: { chance: 0, timer: 12 },
    bg: { top: '#1a0510', mid: '#5c0f2c', bottom: '#b3264d', particle: 'dust', glow: '#ff7aa2' },
  },
  {
    name: N_('Sapphire Lagoon'),
    story: N_('The lagoon spirits want sapphires. Collect them before the tide turns.'),
    kinds: [5, 4, 3, 0, 2, 6, 1, 7], colors: 5, moves: 26,
    layout: ['xx.....xx', 'x.......x', '.........', '.........', '.........', '.........', '.........', 'x.......x', 'xx.....xx'],
    goals: [{ type: 'collect', kind: 5, count: 28 }],
    stars: [7000, 12000, 18000],
    bombs: { chance: 0, timer: 12 },
    bg: { top: '#021b35', mid: '#04558a', bottom: '#2bd2d6', particle: 'bubble', glow: '#7ff3ff' },
  },
  {
    name: N_('Emerald Forest'),
    story: N_('Moss-covered stones block the paths. Match next to them to break them.'),
    kinds: [3, 1, 2, 0, 4, 6, 5, 7], colors: 6, moves: 28,
    layout: ['........', '.r....r.', '........', '...RR...', '...RR...', '........', '.r....r.', '........'],
    goals: [{ type: 'rocks' }, { type: 'score', target: 7000 }],
    stars: [7000, 13000, 19000],
    bombs: { chance: 0, timer: 12 },
    bg: { top: '#06180d', mid: '#14532d', bottom: '#5fb85a', particle: 'firefly', glow: '#d8ff7a' },
  },
  {
    name: N_('Golden Mine'),
    story: N_('Gold ingots locked in cages! Free them and fill the mine carts.'),
    kinds: [2, 7, 1, 0, 3, 5, 6, 4], colors: 6, moves: 28,
    layout: ['........', '........', '.cc..cc.', '........', '..c..c..', '........', 'cc....cc', '........'],
    goals: [{ type: 'cages' }, { type: 'collect', kind: 2, count: 24 }],
    stars: [8000, 14000, 21000],
    bombs: { chance: 0.01, timer: 14 },
    bg: { top: '#1c1206', mid: '#5a3b12', bottom: '#c08a2b', particle: 'ember', glow: '#ffd77a' },
  },
  {
    name: N_('Amethyst Peaks'),
    story: N_('Ticking crystals fall from the peaks. Defuse them before they burst!'),
    kinds: [6, 5, 0, 3, 2, 4, 1, 7], colors: 6, moves: 28,
    layout: ['x......x', '........', '........', '...xx...', '...xx...', '........', '........', 'x......x'],
    goals: [{ type: 'bombs', count: 6 }, { type: 'score', target: 9000 }],
    stars: [9000, 15000, 22000],
    bombs: { chance: 0.035, timer: 9 },
    bg: { top: '#12062b', mid: '#43207a', bottom: '#b07cff', particle: 'snow', glow: '#e6c8ff' },
  },
  {
    name: N_('Lava Forge'),
    story: N_('The forge glows with molten stone. Smash the granite, melt the ice.'),
    kinds: [1, 0, 2, 7, 3, 6, 5, 4], colors: 6, moves: 32,
    layout: ['.........', '..R...R..', '.........', 'iiiiiiiii', '...RSR...', 'iiiiiiiii', '.........', '..R...R..', '.........'],
    goals: [{ type: 'rocks' }, { type: 'ice' }],
    stars: [10000, 17000, 25000],
    bombs: { chance: 0.01, timer: 12 },
    bg: { top: '#120300', mid: '#6b1405', bottom: '#ff6a00', particle: 'ember', glow: '#ffb347' },
  },
  {
    name: N_('Frozen Abyss'),
    story: N_('Layer upon layer of ancient ice. Dig deep.'),
    kinds: [4, 5, 7, 6, 3, 0, 2, 1], colors: 6, moves: 32,
    layout: ['IIIIIIIII', 'I.......I', 'I.iiiii.I', 'I.i...i.I', 'I.i.I.i.I', 'I.i...i.I', 'I.iiiii.I', 'I.......I', 'IIIIIIIII'],
    goals: [{ type: 'ice' }],
    stars: [11000, 18000, 26000],
    bombs: { chance: 0, timer: 12 },
    bg: { top: '#020a1a', mid: '#0d3b66', bottom: '#a8dadc', particle: 'snow', glow: '#e0fbff' },
  },
  {
    name: N_('Starfall Desert'),
    story: N_('Treats rain from the night sky. Catch the bonus goodies!'),
    kinds: [2, 1, 0, 6, 5, 3, 4, 7], colors: 6, moves: 30,
    layout: ['.........', '.........', 'x.......x', 'xx.....xx', 'xxx...xxx', 'xx.....xx', 'x.......x', '.........', '.........'],
    goals: [{ type: 'bonus', count: 4 }, { type: 'score', target: 14000 }],
    stars: [14000, 22000, 30000],
    bombs: { chance: 0.01, timer: 12 },
    bonusBoost: 2.5,
    bg: { top: '#0b0420', mid: '#3d1c5c', bottom: '#e08a3c', particle: 'star', glow: '#ffe3a3' },
  },
  {
    name: N_('Clockwork Citadel'),
    story: N_('Gears grind, cages clank and the bombs are on a timer.'),
    kinds: [7, 2, 5, 0, 3, 6, 1, 4], colors: 7, moves: 32,
    layout: ['c...c...c', '.........', '..r...r..', 'c...c...c', '.........', 'c...c...c', '..r...r..', '.........', 'c...c...c'],
    goals: [{ type: 'cages' }, { type: 'rocks' }, { type: 'score', target: 15000 }],
    stars: [15000, 24000, 33000],
    bombs: { chance: 0.025, timer: 9 },
    bg: { top: '#0d0d0d', mid: '#3b2f2a', bottom: '#a67c52', particle: 'gear', glow: '#ffcf8a' },
  },
  {
    name: N_('Nebula Garden'),
    story: N_('Silver orbs drift among cosmic flowers. Gather them all.'),
    kinds: [7, 6, 4, 5, 0, 3, 2, 1], colors: 7, moves: 34,
    layout: ['x...i...x', '..i...i..', '.i.r.r.i.', 'i.......i', '..r.c.r..', 'i.......i', '.i.r.r.i.', '..i...i..', 'x...i...x'],
    goals: [{ type: 'collect', kind: 7, count: 36 }, { type: 'ice' }],
    stars: [16000, 26000, 36000],
    bombs: { chance: 0.015, timer: 10 },
    bg: { top: '#05010f', mid: '#2a0a4a', bottom: '#d6457a', particle: 'nebula', glow: '#ff9ed2' },
  },
  {
    name: N_('Dragon\'s Hoard'),
    story: N_('The final vault. Ice, granite, cages and bombs guard the dragon’s treasure.'),
    kinds: [0, 2, 6, 5, 3, 7, 1, 4], colors: 7, moves: 38,
    layout: ['I.I...I.I', '.c.....c.', 'I..R.R..I', '...iSi...', '..R.c.R..', '...iSi...', 'I..R.R..I', '.c.....c.', 'I.I...I.I'],
    goals: [{ type: 'ice' }, { type: 'rocks' }, { type: 'cages' }, { type: 'score', target: 20000 }],
    stars: [20000, 32000, 45000],
    bombs: { chance: 0.02, timer: 9 },
    bg: { top: '#0a0000', mid: '#4a0a0a', bottom: '#ffb300', particle: 'ember', glow: '#ffd700' },
  },
];

/** Builds the effective parameters for a level at a difficulty. */
export function levelParams(levelIndex, diffId) {
  const L = LEVELS[levelIndex];
  const D = DIFF_BY_ID[diffId] || DIFF_BY_ID.normal;
  const colors = Math.max(4, Math.min(8, L.colors + D.colors));
  const moves = Math.max(8, Math.round(L.moves * D.moves));
  const scale = (n) => Math.round((n * D.target) / 100) * 100;
  const goals = L.goals.map((g) => {
    const c = { ...g };
    if (g.type === 'score') c.target = scale(g.target);
    if (g.type === 'collect') c.count = Math.max(6, Math.round(g.count * Math.sqrt(D.target)));
    if (g.type === 'bombs') c.count = Math.max(2, Math.round(g.count * Math.sqrt(D.target)));
    return c;
  });
  let bombChance = L.bombs.chance;
  if (bombChance > 0 || D.bombChance > 0) bombChance = Math.max(0, bombChance + (D.bombChance > 0 ? D.bombChance : bombChance * D.bombChance));
  // levels with a bomb goal always need bombs
  if (L.goals.some((g) => g.type === 'bombs')) bombChance = Math.max(bombChance, 0.02);
  return {
    index: levelIndex,
    name: L.name,
    story: L.story,
    layout: L.layout,
    kinds: L.kinds.slice(0, colors),
    moves,
    goals,
    stars: L.stars.map(scale),
    bombChance,
    bombTimer: Math.max(4, L.bombs.timer + D.bombTimer),
    bonusChance: D.bonus * (L.bonusBoost || 1),
    bg: L.bg,
    diff: D,
  };
}

/** Background used behind the title screen. */
export const MENU_LEVEL = {
  name: 'menu',
  bg: { top: '#0b0326', mid: '#2a0d5e', bottom: '#b0186b', particle: 'sparkle', glow: '#ffd1f5' },
};
