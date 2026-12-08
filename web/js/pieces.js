// Definitions of matchable piece kinds, specials and bonus items.

/** Matchable kinds. `shape` selects the procedural sprite. */
export const KINDS = [
  { id: 0, name: 'Ruby', family: 'gem', shape: 'octagon', color: '#ff2d55', symbol: '●' },
  { id: 1, name: 'Amber Boulder', family: 'boulder', shape: 'boulder', color: '#ff8a1f', symbol: '▲' },
  { id: 2, name: 'Gold Ingot', family: 'metal', shape: 'ingot', color: '#ffd23a', symbol: '■' },
  { id: 3, name: 'Emerald', family: 'gem', shape: 'emerald', color: '#20d37a', symbol: '◆' },
  { id: 4, name: 'Turquoise Stone', family: 'stone', shape: 'pebble', color: '#21d4e0', symbol: '✚' },
  { id: 5, name: 'Sapphire', family: 'gem', shape: 'diamond', color: '#3d6bff', symbol: '★' },
  { id: 6, name: 'Amethyst Crystal', family: 'gem', shape: 'crystal', color: '#b04dff', symbol: '♥' },
  { id: 7, name: 'Silver Orb', family: 'metal', shape: 'orb', color: '#d9e3f0', symbol: '✖' },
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
  lineH: { name: 'Row Blaster', desc: 'Clears its whole row' },
  lineV: { name: 'Column Blaster', desc: 'Clears its whole column' },
  bomb: { name: 'Gem Bomb', desc: 'Explodes the 3×3 area around it' },
  prism: { name: 'Prism', desc: 'Clears every piece of the colour it is swapped with' },
};

/**
 * Bonus items: fruits, candy and cookies. They drop onto the board and are
 * collected when a match happens next to them or a blast hits them.
 * `w` is the relative spawn weight.
 */
export const BONUSES = [
  // --- fruits ---
  { id: 'cherry', cat: 'fruit', name: 'Cherries', desc: '+300 points', w: 10 },
  { id: 'strawberry', cat: 'fruit', name: 'Strawberry', desc: '+600 points', w: 8 },
  { id: 'apple', cat: 'fruit', name: 'Apple', desc: '+20 health', w: 9 },
  { id: 'banana', cat: 'fruit', name: 'Banana', desc: '+3 moves', w: 8 },
  { id: 'grapes', cat: 'fruit', name: 'Grapes', desc: 'Double points for 3 moves', w: 6 },
  { id: 'watermelon', cat: 'fruit', name: 'Watermelon', desc: '+1000 points and blasts a row', w: 4 },
  { id: 'orange', cat: 'fruit', name: 'Orange', desc: '+2 moves and +10 health', w: 7 },
  { id: 'pineapple', cat: 'fruit', name: 'Pineapple', desc: '+1 shuffle charge and +200 points', w: 5 },
  { id: 'lemon', cat: 'fruit', name: 'Lemon', desc: 'Defuses every time bomb', w: 5 },
  // --- candy ---
  { id: 'lollipop', cat: 'candy', name: 'Lollipop', desc: '+1 hammer charge', w: 6 },
  { id: 'candycane', cat: 'candy', name: 'Candy Cane', desc: 'Blasts a whole column', w: 6 },
  { id: 'gummy', cat: 'candy', name: 'Gummy Bear', desc: 'Turns 3 pieces into blasters', w: 5 },
  { id: 'chocolate', cat: 'candy', name: 'Chocolate Bar', desc: 'Plants a gem bomb', w: 5 },
  { id: 'swirl', cat: 'candy', name: 'Rainbow Swirl', desc: 'Creates a prism', w: 3 },
  { id: 'jellybean', cat: 'candy', name: 'Jelly Beans', desc: '+1 free swap charge', w: 5 },
  { id: 'cotton', cat: 'candy', name: 'Cotton Candy', desc: 'Melts all ice on the board a layer', w: 4 },
  // --- cookies ---
  { id: 'cookie', cat: 'cookie', name: 'Chocolate Chip Cookie', desc: '+1 life', w: 3 },
  { id: 'golden', cat: 'cookie', name: 'Golden Cookie', desc: '+1 life and +50 health', w: 1 },
  { id: 'fortune', cat: 'cookie', name: 'Fortune Cookie', desc: 'A random surprise', w: 4 },
  { id: 'macaron', cat: 'cookie', name: 'Macaron', desc: 'Shield: blocks the next damage', w: 4 },
  { id: 'gingerbread', cat: 'cookie', name: 'Gingerbread Man', desc: '+5 moves', w: 3 },
  { id: 'donut', cat: 'cookie', name: 'Donut', desc: 'Restores full health', w: 3 },
  { id: 'starcookie', cat: 'cookie', name: 'Star Cookie', desc: 'Triple points for 2 moves', w: 2 },
  { id: 'cracker', cat: 'cookie', name: 'Rock Cracker', desc: 'Cracks every stone block once', w: 3 },
];

export const BONUS_BY_ID = Object.fromEntries(BONUSES.map((b) => [b.id, b]));
