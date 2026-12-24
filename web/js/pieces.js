// Definitions of matchable piece kinds, specials and bonus items.

import { N_ } from './i18n.js';

/** Matchable kinds. `shape` selects the procedural sprite. */
export const KINDS = [
  { id: 0, name: N_('Ruby'), family: N_('gem'), shape: 'octagon', color: '#ff2d55', symbol: '●' },
  { id: 1, name: N_('Amber Boulder'), family: N_('boulder'), shape: 'boulder', color: '#ff8a1f', symbol: '▲' },
  { id: 2, name: N_('Gold Ingot'), family: N_('metal'), shape: 'ingot', color: '#ffd23a', symbol: '■' },
  { id: 3, name: N_('Emerald'), family: N_('gem'), shape: 'emerald', color: '#20d37a', symbol: '◆' },
  { id: 4, name: N_('Turquoise Stone'), family: N_('stone'), shape: 'pebble', color: '#21d4e0', symbol: '✚' },
  { id: 5, name: N_('Sapphire'), family: N_('gem'), shape: 'diamond', color: '#3d6bff', symbol: '★' },
  { id: 6, name: N_('Amethyst Crystal'), family: N_('gem'), shape: 'crystal', color: '#b04dff', symbol: '♥' },
  { id: 7, name: N_('Silver Orb'), family: N_('metal'), shape: 'orb', color: '#d9e3f0', symbol: '✖' },
];

/** Alternative colour palettes (same order as KINDS). */
export const PALETTES = {
  classic: KINDS.map((k) => k.color),
  vivid: ['#ff0044', '#ff7700', '#ffe600', '#00e05a', '#00e5ff', '#2255ff', '#c400ff', '#ffffff'],
  pastel: ['#ff8fa8', '#ffb877', '#ffe58a', '#8fe8b4', '#8ff0f5', '#99b2ff', '#d4a6ff', '#eef2f8'],
  // Okabe-Ito colour-blind safe palette (+ grey); shapes differ too.
  colorblind: ['#d55e00', '#e69f00', '#f0e442', '#009e73', '#56b4e9', '#0072b2', '#cc79a7', '#bbbbbb'],
};

export const SPECIALS = {
  lineH: { name: N_('Row Blaster'), desc: N_('Clears its whole row') },
  lineV: { name: N_('Column Blaster'), desc: N_('Clears its whole column') },
  bomb: { name: N_('Gem Bomb'), desc: N_('Explodes the 3×3 area around it') },
  prism: { name: N_('Prism'), desc: N_('Clears every piece of the colour it is swapped with') },
};

/**
 * Bonus items: fruits, candy and cookies. They drop onto the board and are
 * collected when a match happens next to them or a blast hits them.
 * `w` is the relative spawn weight.
 */
export const BONUSES = [
  // --- fruits ---
  { id: 'cherry', cat: 'fruit', name: N_('Cherries'), desc: N_('+300 points'), w: 10 },
  { id: 'strawberry', cat: 'fruit', name: N_('Strawberry'), desc: N_('+600 points'), w: 8 },
  { id: 'apple', cat: 'fruit', name: N_('Apple'), desc: N_('+20 health'), w: 9 },
  { id: 'banana', cat: 'fruit', name: N_('Banana'), desc: N_('+3 moves'), w: 8 },
  { id: 'grapes', cat: 'fruit', name: N_('Grapes'), desc: N_('Double points for 3 moves'), w: 6 },
  { id: 'watermelon', cat: 'fruit', name: N_('Watermelon'), desc: N_('+1000 points and blasts a row'), w: 4 },
  { id: 'orange', cat: 'fruit', name: N_('Orange'), desc: N_('+2 moves and +10 health'), w: 7 },
  { id: 'pineapple', cat: 'fruit', name: N_('Pineapple'), desc: N_('+1 shuffle charge and +200 points'), w: 5 },
  { id: 'lemon', cat: 'fruit', name: N_('Lemon'), desc: N_('Defuses every time bomb'), w: 5 },
  // --- candy ---
  { id: 'lollipop', cat: 'candy', name: N_('Lollipop'), desc: N_('+1 hammer charge'), w: 6 },
  { id: 'candycane', cat: 'candy', name: N_('Candy Cane'), desc: N_('Blasts a whole column'), w: 6 },
  { id: 'gummy', cat: 'candy', name: N_('Gummy Bear'), desc: N_('Turns 3 pieces into blasters'), w: 5 },
  { id: 'chocolate', cat: 'candy', name: N_('Chocolate Bar'), desc: N_('Plants a gem bomb'), w: 5 },
  { id: 'swirl', cat: 'candy', name: N_('Rainbow Swirl'), desc: N_('Creates a prism'), w: 3 },
  { id: 'jellybean', cat: 'candy', name: N_('Jelly Beans'), desc: N_('+1 free swap charge'), w: 5 },
  { id: 'cotton', cat: 'candy', name: N_('Cotton Candy'), desc: N_('Melts all ice on the board a layer'), w: 4 },
  // --- cookies ---
  { id: 'cookie', cat: 'cookie', name: N_('Chocolate Chip Cookie'), desc: N_('+1 life'), w: 3 },
  { id: 'golden', cat: 'cookie', name: N_('Golden Cookie'), desc: N_('+1 life and +50 health'), w: 1 },
  { id: 'fortune', cat: 'cookie', name: N_('Fortune Cookie'), desc: N_('A random surprise'), w: 4 },
  { id: 'macaron', cat: 'cookie', name: N_('Macaron'), desc: N_('Shield: blocks the next damage'), w: 4 },
  { id: 'gingerbread', cat: 'cookie', name: N_('Gingerbread Man'), desc: N_('+5 moves'), w: 3 },
  { id: 'donut', cat: 'cookie', name: N_('Donut'), desc: N_('Restores full health'), w: 3 },
  { id: 'starcookie', cat: 'cookie', name: N_('Star Cookie'), desc: N_('Triple points for 2 moves'), w: 2 },
  { id: 'cracker', cat: 'cookie', name: N_('Rock Cracker'), desc: N_('Cracks every stone block once'), w: 3 },
];

export const BONUS_BY_ID = Object.fromEntries(BONUSES.map((b) => [b.id, b]));
