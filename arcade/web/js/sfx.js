// Small synthesized UI sounds (no audio files).
let ctx = null;
let enabled = true;
let volume = 0.5;

export function configureSfx(on, vol) {
  enabled = on;
  volume = vol;
}

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function blip(freq, dur, type = 'square', gain = 0.06, slide = 0) {
  if (!enabled || volume <= 0) return;
  const a = ac();
  if (!a) return;
  const t = a.currentTime;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain * volume, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  move: () => blip(660, 0.05, 'square', 0.035),
  select: () => { blip(523, 0.08, 'square', 0.05); setTimeout(() => blip(784, 0.12, 'square', 0.05), 70); },
  back: () => blip(392, 0.09, 'triangle', 0.06, 0.6),
  coin: () => { blip(988, 0.07, 'square', 0.05); setTimeout(() => blip(1319, 0.25, 'square', 0.05), 80); },
  chat: () => blip(1200, 0.05, 'sine', 0.05),
  fanfare: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => blip(f, 0.16, 'square', 0.05), i * 110)),
};
