// Launcher settings, kept in localStorage. The input part is sent to every
// game's bridge, so one configuration covers all games.
export const BUTTONS = ['up', 'down', 'left', 'right', 'a', 'b', 'x', 'y', 'start', 'select'];
export const BUTTON_LABELS = {
  up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  a: 'A · Action', b: 'B · Special', x: 'X', y: 'Y', start: 'Start', select: 'Select · Pause',
};

// Physical keys -> virtual buttons.
export const PRESETS = {
  off: { label: 'Game defaults', remap: {} },
  arcade: {
    label: 'Arcade layout',
    remap: {
      KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
      KeyJ: 'a', KeyK: 'b', KeyL: 'x', KeyI: 'y', Enter: 'start', Backspace: 'select',
    },
  },
  lefty: {
    label: 'Left-handed',
    remap: {
      KeyI: 'up', KeyK: 'down', KeyJ: 'left', KeyL: 'right',
      KeyF: 'a', KeyD: 'b', KeyS: 'x', KeyE: 'y', Space: 'start', Tab: 'select',
    },
  },
};

const KEY = 'arcade.settings.v1';
const DEFAULTS = {
  preset: 'off',
  remap: {},
  gamepad: true,
  deadzone: 0.35,
  exitHold: 900,
  sound: true,
  volume: 0.5,
  crt: false,
  motion: true,
  autoReturn: 20,
};

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...s, remap: { ...(s.remap || {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

// What the bridge needs.
export function effectiveRemap(s) {
  return { ...((PRESETS[s.preset] || PRESETS.off).remap), ...s.remap };
}

export function bridgeSettings(s) {
  return { remap: effectiveRemap(s), gamepad: s.gamepad, deadzone: s.deadzone, exitHold: s.exitHold };
}

export function keyLabel(code) {
  if (!code) return '—';
  const m = /^Key([A-Z])$/.exec(code) || /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  const names = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Enter: 'Enter',
    Escape: 'Esc', Backspace: '⌫', Tab: 'Tab', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'Alt', Slash: '/',
  };
  return names[code] || code;
}
