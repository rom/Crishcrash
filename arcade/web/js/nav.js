// Launcher input: keyboard and gamepad navigation of the menus, using the
// same virtual buttons and bindings as the games.
import { PRESETS } from './settings.js';

const DEFAULT_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  Enter: 'a', Space: 'a', Escape: 'b', Backspace: 'b', KeyQ: 'prev', KeyE: 'next', Tab: null,
};
const PAD = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'prev', 5: 'next', 8: 'select', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };

export function startNav(getSettings, handler) {
  function onKey(e) {
    const t = e.target;
    const tag = (t && t.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s = getSettings();
    const remap = { ...(PRESETS[s.preset] ? PRESETS[s.preset].remap : {}), ...s.remap };
    let b = DEFAULT_KEYS[e.code];
    if (remap[e.code]) b = remap[e.code] === 'select' ? 'b' : remap[e.code] === 'start' ? 'a' : remap[e.code];
    if (!b) return;
    if (handler(b, e.repeat) !== false) e.preventDefault();
  }
  window.addEventListener('keydown', onKey);

  const prev = {};
  let lastAxis = 0;
  let raf = 0;
  function poll(now) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      for (const [i, b] of Object.entries(PAD)) {
        const down = !!(gp.buttons[i] && gp.buttons[i].pressed);
        const k = gp.index + ':' + i;
        if (down && !prev[k]) handler(b, false);
        prev[k] = down;
      }
      const [x = 0, y = 0] = gp.axes;
      if (now - lastAxis > 180) {
        const dz = getSettings().deadzone || 0.35;
        let b = null;
        if (x < -dz - 0.2) b = 'left'; else if (x > dz + 0.2) b = 'right';
        else if (y < -dz - 0.2) b = 'up'; else if (y > dz + 0.2) b = 'down';
        if (b) { handler(b, false); lastAxis = now; }
      }
    }
    raf = requestAnimationFrame(poll);
  }
  raf = requestAnimationFrame(poll);
  return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); };
}
