// Arcade bridge. Injected by the launcher's gateway as the first script of
// every game page; served as /__arcade/bridge.js on the game's own origin
// (so it passes the games' "script-src 'self'" policies) and wrapped by the
// server as (function(){ var c = {...config...}; <this file> })();
//
// It connects a game that knows nothing about the arcade to the launcher:
//   * hold Escape (or Select+Start on a gamepad) to leave the game,
//     F9 / gamepad Home opens the arcade menu,
//   * a finished round (score submitted to the game's API) is reported so
//     the launcher can take over,
//   * the arcade's shared input settings: keyboard remapping and gamepad
//     support for games that have none, both by synthesising key events.
// Messages are only exchanged with the launcher origin (c.launcher).
/* global c */
'use strict';

var framed = window.parent && window.parent !== window;
var settings = { remap: {}, gamepad: true, deadzone: 0.35, exitHold: 900, pad: null };
var BUTTONS = ['up', 'down', 'left', 'right', 'a', 'b', 'x', 'y', 'start', 'select'];
var STD_PAD = { a: 0, b: 1, x: 2, y: 3, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };

function post(msg) {
  if (!framed) return;
  msg.source = 'arcade-bridge';
  msg.game = c.game;
  try { window.parent.postMessage(msg, c.launcher); } catch (e) { /* launcher gone */ }
}

window.addEventListener('message', function (e) {
  if (!framed || e.source !== window.parent || e.origin !== c.launcher) return;
  var m = e.data;
  if (!m || m.source !== 'arcade-launcher') return;
  if (m.type === 'settings' && m.settings) {
    var s = m.settings;
    settings.remap = s.remap && typeof s.remap === 'object' ? s.remap : {};
    settings.gamepad = s.gamepad !== false;
    settings.deadzone = typeof s.deadzone === 'number' ? s.deadzone : 0.35;
    settings.exitHold = typeof s.exitHold === 'number' ? s.exitHold : 900;
    settings.pad = s.pad && typeof s.pad === 'object' ? s.pad : null;
  } else if (m.type === 'focus') {
    try { window.focus(); } catch (err) { /* ignore */ }
  } else if (m.type === 'release') {
    releaseAll();
  }
});

// --- synthetic keys ---------------------------------------------------------

var KEYS = {
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
  Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8],
  ShiftLeft: ['Shift', 16], ShiftRight: ['Shift', 16], ControlLeft: ['Control', 17], ControlRight: ['Control', 17],
  AltLeft: ['Alt', 18], Slash: ['/', 191], Period: ['.', 190], Comma: [',', 188], Minus: ['-', 189], Equal: ['=', 187]
};
function keyInfo(code) {
  if (KEYS[code]) return KEYS[code];
  var m = /^Key([A-Z])$/.exec(code);
  if (m) return [m[1].toLowerCase(), m[1].charCodeAt(0)];
  m = /^Digit([0-9])$/.exec(code);
  if (m) return [m[1], 48 + Number(m[1])];
  m = /^F([0-9]{1,2})$/.exec(code);
  if (m) return [code, 111 + Number(m[1])];
  return [code, 0];
}

var synthetic = typeof WeakSet === 'function' ? new WeakSet() : null;
var held = {}; // code -> true while a synthetic key is down

function fire(type, code) {
  var info = keyInfo(code);
  var ev = new KeyboardEvent(type, {
    key: info[0], code: code, bubbles: true, cancelable: true, composed: true,
    location: /Right$/.test(code) ? 2 : (/Left$/.test(code) && /Shift|Control|Alt|Meta/.test(code) ? 1 : 0)
  });
  try {
    Object.defineProperty(ev, 'keyCode', { get: function () { return info[1]; } });
    Object.defineProperty(ev, 'which', { get: function () { return info[1]; } });
  } catch (e) { /* ignore */ }
  if (synthetic) synthetic.add(ev);
  var t = document.activeElement && document.activeElement !== document.documentElement ? document.activeElement : (document.body || document);
  t.dispatchEvent(ev);
}
function press(code) { if (!held[code]) { held[code] = true; fire('keydown', code); } }
function release(code) { if (held[code]) { delete held[code]; fire('keyup', code); } }
function releaseAll() { Object.keys(held).forEach(release); }

// --- keyboard: exit / menu hot keys and remapping ---------------------------

var escDown = 0, escTimer = 0;
function holdProgress(start, kind) {
  cancelAnimationFrame(escTimer);
  function tick() {
    var p = Math.min(1, (performance.now() - start) / settings.exitHold);
    post({ type: 'exitProgress', progress: p, via: kind });
    if (p >= 1) { escDown = 0; releaseAll(); post({ type: 'exit', reason: kind }); return; }
    escTimer = requestAnimationFrame(tick);
  }
  escTimer = requestAnimationFrame(tick);
}
function holdCancel(kind) {
  cancelAnimationFrame(escTimer);
  post({ type: 'exitProgress', progress: 0, via: kind });
}

function isEditable(el) {
  if (!el) return false;
  var t = (el.tagName || '').toLowerCase();
  return t === 'input' || t === 'textarea' || t === 'select' || el.isContentEditable;
}

function onKey(e) {
  if (synthetic && synthetic.has(e)) return;
  var down = e.type === 'keydown';
  if (framed && e.code === 'Escape') {
    if (down && !e.repeat && !escDown) { escDown = performance.now(); holdProgress(escDown, 'keyboard'); }
    if (!down && escDown) { escDown = 0; holdCancel('keyboard'); }
  }
  if (framed && e.code === 'F9') {
    e.preventDefault(); e.stopImmediatePropagation();
    if (down && !e.repeat) post({ type: 'menu' });
    return;
  }
  if (isEditable(e.target)) return;
  // remap: physical code -> virtual button -> the key this game expects
  var btn = settings.remap[e.code];
  if (!btn) return;
  var target = c.keys[btn];
  if (!target || target === e.code) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (down) { if (!e.repeat) press(target); } else release(target);
}
window.addEventListener('keydown', onKey, true);
window.addEventListener('keyup', onKey, true);
window.addEventListener('blur', function () { releaseAll(); if (escDown) { escDown = 0; holdCancel('keyboard'); } });

// --- gamepad ----------------------------------------------------------------

var padState = {}, comboStart = 0, homeDown = false;
function pressedButtons(gp) {
  var map = settings.pad || STD_PAD, out = {}, dz = settings.deadzone;
  BUTTONS.forEach(function (b) {
    var i = map[b];
    var bt = typeof i === 'number' ? gp.buttons[i] : null;
    out[b] = !!(bt && (bt.pressed || bt.value > 0.5));
  });
  var ax = gp.axes || [];
  if (ax.length >= 2) {
    if (ax[0] < -dz) out.left = true;
    if (ax[0] > dz) out.right = true;
    if (ax[1] < -dz) out.up = true;
    if (ax[1] > dz) out.down = true;
  }
  out.home = !!(gp.buttons[16] && gp.buttons[16].pressed);
  return out;
}
function pollPads() {
  var pads = navigator.getGamepads ? navigator.getGamepads() : [];
  var any = {};
  for (var i = 0; i < pads.length; i++) {
    if (!pads[i] || !pads[i].connected) continue;
    var p = pressedButtons(pads[i]);
    for (var k in p) if (p[k]) any[k] = true;
  }
  // exit combo: Select + Start held
  if (any.select && any.start) {
    if (!comboStart) { comboStart = performance.now(); holdProgress(comboStart, 'gamepad'); }
  } else if (comboStart) { comboStart = 0; holdCancel('gamepad'); }
  if (any.home && !homeDown) post({ type: 'menu' });
  homeDown = !!any.home;
  if (settings.gamepad && !c.nativeGamepad && !comboStart) {
    BUTTONS.forEach(function (b) {
      var code = c.keys[b];
      if (!code) return;
      if (any[b] && !padState[b]) press(code);
      if (!any[b] && padState[b]) release(code);
      padState[b] = !!any[b];
    });
  }
  requestAnimationFrame(pollPads);
}
if (framed && navigator.getGamepads) requestAnimationFrame(pollPads);

// --- end of round detection ---------------------------------------------------

function samePath(u) {
  if (!c.submitPath) return false;
  try {
    var url = new URL(u, location.href);
    return url.origin === location.origin && url.pathname === c.submitPath;
  } catch (e) { return false; }
}
function scoreFrom(body) {
  if (typeof body !== 'string') return null;
  try {
    var j = JSON.parse(body);
    var v = j.score != null ? j.score : (j.points != null ? j.points : null);
    return typeof v === 'number' && isFinite(v) ? v : null;
  } catch (e) { return null; }
}
function roundOver(body, ok) {
  post({ type: 'gameover', score: scoreFrom(body), accepted: !!ok });
}
if (framed && c.submitPath && window.fetch) {
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var p = origFetch.apply(this, arguments);
    if (method === 'POST' && samePath(url)) {
      var body = init && init.body;
      p.then(function (r) { roundOver(body, r.ok); }, function () { roundOver(body, false); });
    }
    return p;
  };
}
if (framed && c.submitPath && window.XMLHttpRequest) {
  var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__arcade = String(method).toUpperCase() === 'POST' && samePath(url);
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__arcade) {
      var x = this;
      x.addEventListener('loadend', function () { roundOver(body, x.status >= 200 && x.status < 300); });
    }
    return send.apply(this, arguments);
  };
}

post({ type: 'hello', title: c.title });
document.addEventListener('DOMContentLoaded', function () { post({ type: 'ready' }); });
