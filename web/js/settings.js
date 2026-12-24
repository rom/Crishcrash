// Player settings persisted in localStorage.

import { N_, t } from './i18n.js';

const STORAGE_KEY = 'crishcrash.settings.v1';
const PROGRESS_KEY = 'crishcrash.progress.v1';

export const ACTIONS = [
  { id: 'up', label: N_('Move cursor up') },
  { id: 'down', label: N_('Move cursor down') },
  { id: 'left', label: N_('Move cursor left') },
  { id: 'right', label: N_('Move cursor right') },
  { id: 'select', label: N_('Select / swap') },
  { id: 'hint', label: N_('Show hint') },
  { id: 'hammer', label: N_('Use hammer') },
  { id: 'freeSwap', label: N_('Use free swap') },
  { id: 'shuffle', label: N_('Use shuffle') },
  { id: 'pause', label: N_('Pause / menu') },
  { id: 'mute', label: N_('Mute all sound') },
  { id: 'music', label: N_('Toggle music') },
];

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  select: ['Space', 'Enter'],
  hint: ['KeyH', ''],
  hammer: ['Digit1', 'KeyQ'],
  freeSwap: ['Digit2', 'KeyE'],
  shuffle: ['Digit3', 'KeyR'],
  pause: ['Escape', 'KeyP'],
  mute: ['KeyM', ''],
  music: ['KeyN', ''],
};

export const THEMES = {
  midnight: { name: N_('Midnight'), board: 'rgba(12,16,40,0.55)', cellA: 'rgba(255,255,255,0.06)', cellB: 'rgba(255,255,255,0.02)', accent: '#7c5cff', levelBg: true },
  aurora: { name: N_('Aurora'), board: 'rgba(5,30,35,0.5)', cellA: 'rgba(120,255,220,0.08)', cellB: 'rgba(120,255,220,0.03)', accent: '#2ee6b6', levelBg: true },
  candy: { name: N_('Candy'), board: 'rgba(255,240,250,0.45)', cellA: 'rgba(255,120,190,0.18)', cellB: 'rgba(255,255,255,0.25)', accent: '#ff4fa3', levelBg: true, tint: 'rgba(255,170,220,0.25)' },
  ocean: { name: N_('Ocean'), board: 'rgba(0,30,70,0.5)', cellA: 'rgba(80,170,255,0.1)', cellB: 'rgba(80,170,255,0.04)', accent: '#2f9bff', levelBg: true, tint: 'rgba(0,80,160,0.25)' },
  forest: { name: N_('Forest'), board: 'rgba(10,35,15,0.55)', cellA: 'rgba(150,255,120,0.08)', cellB: 'rgba(150,255,120,0.03)', accent: '#6bd94f', levelBg: true, tint: 'rgba(20,90,30,0.25)' },
  retro: { name: N_('Retro Arcade'), board: 'rgba(0,0,0,0.75)', cellA: 'rgba(0,255,140,0.1)', cellB: 'rgba(0,255,140,0.03)', accent: '#00ff8c', levelBg: false, retro: true },
  contrast: { name: N_('High Contrast'), board: '#000000', cellA: '#1e1e1e', cellB: '#111111', accent: '#ffff00', levelBg: false, contrast: true },
};

export const DEFAULTS = {
  playerName: '',
  difficulty: 'normal',
  theme: 'midnight',
  palette: 'classic',
  symbols: false,
  musicVolume: 0.55,
  sfxVolume: 0.8,
  muted: false,
  musicOn: true,
  animSpeed: 1,
  particles: 'high',
  screenShake: true,
  hints: true,
  reducedMotion: false,
  showFps: false,
  lang: '', // en | sv | '' = as the browser
  keys: DEFAULT_KEYS,
};

export function loadSettings(serverDefaults = {}) {
  let s = {};
  try {
    s = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    s = {};
  }
  const merged = { ...DEFAULTS, ...serverDefaults, ...s };
  merged.keys = { ...DEFAULT_KEYS, ...(s.keys || {}) };
  if (!THEMES[merged.theme]) merged.theme = 'midnight';
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches && s.reducedMotion === undefined) {
    merged.reducedMotion = true;
  }
  return merged;
}

export function saveSettings(s) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage may be unavailable (private mode) */
  }
}

/** Highest unlocked level per difficulty. */
export function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function saveProgress(p) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function keyLabel(code) {
  if (!code) return '—';
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Arrow(.*)/, (m, d) => ({ Up: '↑', Down: '↓', Left: '←', Right: '→' })[d])
    .replace('Space', t('Space'))
    .replace('Escape', 'Esc');
}

/** Returns the action bound to a KeyboardEvent.code, if any. */
export function actionForKey(keys, code) {
  for (const [action, codes] of Object.entries(keys)) if (codes.includes(code)) return action;
  return null;
}
