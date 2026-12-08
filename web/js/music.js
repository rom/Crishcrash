// Song definitions for the procedural music sequencer in audio.js.
// Each level has its own key, mode, tempo, chord progression, instruments and
// drum groove. Melodies are generated deterministically from `seed`.

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
};

export const INSTRUMENTS = {
  pad: { waves: ['sawtooth', 'sawtooth'], detune: 9, a: 0.6, d: 0.4, s: 0.7, r: 1.2, cutoff: 1400, q: 0.5, gain: 0.05, reverb: 0.55 },
  warmPad: { waves: ['triangle', 'sine'], detune: 5, a: 0.8, d: 0.5, s: 0.8, r: 1.5, cutoff: 2200, q: 0.3, gain: 0.07, reverb: 0.6 },
  glassPad: { waves: ['sine', 'triangle'], detune: 12, a: 1.2, d: 0.5, s: 0.7, r: 2.0, cutoff: 4000, q: 0.2, gain: 0.06, reverb: 0.75 },
  bass: { waves: ['sawtooth'], a: 0.005, d: 0.15, s: 0.5, r: 0.08, cutoff: 600, q: 4, fenv: 900, gain: 0.16, reverb: 0.05 },
  subBass: { waves: ['sine', 'triangle'], detune: 0, a: 0.005, d: 0.2, s: 0.8, r: 0.1, cutoff: 500, q: 0.5, gain: 0.22, reverb: 0 },
  pluckBass: { waves: ['square'], a: 0.002, d: 0.12, s: 0.25, r: 0.06, cutoff: 700, q: 6, fenv: 1600, gain: 0.11, reverb: 0.05 },
  lead: { waves: ['square', 'square'], detune: 7, a: 0.01, d: 0.1, s: 0.6, r: 0.18, cutoff: 3200, q: 1, gain: 0.05, reverb: 0.3, vib: 5 },
  sawLead: { waves: ['sawtooth', 'sawtooth'], detune: 11, a: 0.02, d: 0.2, s: 0.6, r: 0.25, cutoff: 2600, q: 3, fenv: 1800, gain: 0.05, reverb: 0.35, vib: 5.5 },
  flute: { waves: ['triangle', 'sine'], detune: 3, a: 0.05, d: 0.1, s: 0.8, r: 0.25, cutoff: 5000, q: 0.2, gain: 0.09, reverb: 0.45, vib: 5 },
  bell: { waves: ['sine', 'triangle'], ratio: 2.01, a: 0.002, d: 0.6, s: 0.0, r: 0.8, cutoff: 8000, q: 0.1, gain: 0.08, reverb: 0.6 },
  pluck: { waves: ['triangle', 'square'], detune: 4, a: 0.002, d: 0.18, s: 0.0, r: 0.15, cutoff: 3500, q: 2, fenv: 2500, gain: 0.07, reverb: 0.35 },
  arp: { waves: ['square'], a: 0.002, d: 0.08, s: 0.2, r: 0.06, cutoff: 2400, q: 4, fenv: 2000, gain: 0.035, reverb: 0.4 },
  brass: { waves: ['sawtooth', 'square'], detune: 6, a: 0.06, d: 0.2, s: 0.7, r: 0.2, cutoff: 1800, q: 2, fenv: 1400, gain: 0.06, reverb: 0.3, vib: 4.5 },
};

// drum patterns over 16 steps: x = hit, o = accent (kick/snare), h = open hat
export const SONGS = {
  menu: {
    title: 'Gem Dreams', bpm: 92, root: 60, scale: 'lydian', prog: [0, 4, 5, 3], seed: 11,
    pad: 'glassPad', bass: 'subBass', lead: 'bell', arp: 'arp', swing: 0.1,
    bassPat: 'x.......x...x...', kick: 'x.......x.......', snare: '........x.......', hat: '..x...x...x...x.',
    leadDensity: 0.35, leadOct: 1,
  },
  0: {
    title: 'Meadow Morning', bpm: 112, root: 60, scale: 'major', prog: [0, 5, 3, 4], seed: 101,
    pad: 'warmPad', bass: 'pluckBass', lead: 'lead', arp: 'arp', swing: 0.12,
    bassPat: 'x..x..x.x..x.x..', kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.xh',
    leadDensity: 0.55, leadOct: 1,
  },
  1: {
    title: 'Crimson Echoes', bpm: 100, root: 62, scale: 'minor', prog: [0, 5, 6, 4], seed: 202,
    pad: 'pad', bass: 'bass', lead: 'sawLead', arp: null, swing: 0,
    bassPat: 'x...x.x.x...x.x.', kick: 'x.....x...x.....', snare: '....x.......x..x', hat: '..x...x...x...x.',
    leadDensity: 0.45, leadOct: 0,
  },
  2: {
    title: 'Lagoon Lullaby', bpm: 88, root: 65, scale: 'mixolydian', prog: [0, 3, 6, 4], seed: 303,
    pad: 'glassPad', bass: 'subBass', lead: 'flute', arp: 'arp', swing: 0.18,
    bassPat: 'x.....x...x.....', kick: 'x.........x.....', snare: '....x.......x...', hat: 'x..x..x..x..x..x',
    leadDensity: 0.4, leadOct: 0,
  },
  3: {
    title: 'Fireflies', bpm: 108, root: 55, scale: 'dorian', prog: [0, 3, 0, 4], seed: 404,
    pad: 'warmPad', bass: 'pluckBass', lead: 'flute', arp: 'arp', swing: 0.15,
    bassPat: 'x..x...xx..x....', kick: 'x..x....x..x....', snare: '....x.......x...', hat: '.xx..xx..xx..xx.',
    leadDensity: 0.5, leadOct: 1,
  },
  4: {
    title: 'Gold Rush', bpm: 124, root: 57, scale: 'mixolydian', prog: [0, 6, 3, 0], seed: 505,
    pad: 'pad', bass: 'bass', lead: 'pluck', arp: null, swing: 0.2,
    bassPat: 'x.x.x.x.x.x.x.x.', kick: 'x...x...x...x...', snare: '....o.......o.x.', hat: 'xxxxxxxxxxxxxxxx',
    leadDensity: 0.65, leadOct: 1,
  },
  5: {
    title: 'Ticking Peaks', bpm: 90, root: 52, scale: 'phrygian', prog: [0, 1, 0, 6], seed: 606,
    pad: 'glassPad', bass: 'subBass', lead: 'bell', arp: 'arp', swing: 0,
    bassPat: 'x.......x..x....', kick: 'x.......x.......', snare: '........x.......', hat: 'x.x.x.x.x.x.x.x.',
    leadDensity: 0.35, leadOct: 1,
  },
  6: {
    title: 'Forge of Fury', bpm: 140, root: 50, scale: 'harmonic', prog: [0, 5, 4, 4], seed: 707,
    pad: 'pad', bass: 'bass', lead: 'sawLead', arp: 'arp', swing: 0,
    bassPat: 'xxx.xxx.xxx.x.x.', kick: 'x.x...x.x.x...x.', snare: '....o.......o...', hat: 'x.xhx.x.x.xhx.x.',
    leadDensity: 0.6, leadOct: 0,
  },
  7: {
    title: 'Glacier Hymn', bpm: 76, root: 54, scale: 'minor', prog: [0, 3, 5, 4], seed: 808,
    pad: 'glassPad', bass: 'subBass', lead: 'bell', arp: null, swing: 0,
    bassPat: 'x...............', kick: 'x.......x.......', snare: '........x.......', hat: '....x.......x...',
    leadDensity: 0.3, leadOct: 1,
  },
  8: {
    title: 'Desert Starfall', bpm: 104, root: 57, scale: 'harmonic', prog: [0, 6, 5, 4], seed: 909,
    pad: 'warmPad', bass: 'pluckBass', lead: 'flute', arp: 'arp', swing: 0.22,
    bassPat: 'x..x..x...x..x..', kick: 'x..x..x...x.....', snare: '....x..x....x...', hat: 'x.xxx.xxx.xxx.xx',
    leadDensity: 0.55, leadOct: 1,
  },
  9: {
    title: 'Clockwork March', bpm: 120, root: 48, scale: 'minor', prog: [0, 3, 4, 0], seed: 1010,
    pad: 'pad', bass: 'pluckBass', lead: 'brass', arp: 'arp', swing: 0,
    bassPat: 'x.x.x.x.x.x.x.x.', kick: 'x...x...x...x...', snare: '..x...x...x...xx', hat: 'xxxxxxxxxxxxxxxx',
    leadDensity: 0.5, leadOct: 0,
  },
  10: {
    title: 'Nebula Bloom', bpm: 96, root: 62, scale: 'lydian', prog: [0, 1, 4, 3], seed: 1111,
    pad: 'glassPad', bass: 'subBass', lead: 'lead', arp: 'arp', swing: 0.1,
    bassPat: 'x.....x.....x...', kick: 'x.....x...x.....', snare: '....x.......x...', hat: '..h...h...h...h.',
    leadDensity: 0.45, leadOct: 1,
  },
  11: {
    title: "Dragon's Hoard", bpm: 150, root: 53, scale: 'minor', prog: [0, 6, 5, 4, 0, 6, 3, 4], seed: 1212,
    pad: 'pad', bass: 'bass', lead: 'brass', arp: 'arp', swing: 0,
    bassPat: 'x.xxx.xxx.xxx.xx', kick: 'x.x.x.x.x.x.x.x.', snare: '....o.......o.oo', hat: 'xhxhxhxhxhxhxhxh',
    leadDensity: 0.7, leadOct: 0,
  },
};

export const JINGLES = {
  victory: { bpm: 140, inst: 'pluck', notes: [[72, 0, 1], [76, 1, 1], [79, 2, 1], [84, 3, 3], [83, 6, 1], [84, 7, 5]], chord: [60, 64, 67, 72] },
  defeat: { bpm: 90, inst: 'sawLead', notes: [[67, 0, 2], [66, 2, 2], [65, 4, 2], [64, 6, 6]], chord: [52, 55, 58] },
  gameover: { bpm: 70, inst: 'bell', notes: [[64, 0, 2], [60, 2, 2], [57, 4, 2], [52, 6, 8]], chord: [45, 52, 57] },
  levelstart: { bpm: 160, inst: 'arp', notes: [[60, 0, 1], [64, 1, 1], [67, 2, 1], [72, 3, 2]], chord: null },
};
