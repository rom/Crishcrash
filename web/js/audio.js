// Web Audio engine: synthesized sound effects and a look-ahead music
// sequencer. No audio files are needed; everything is generated at runtime.

import { SONGS, SCALES, INSTRUMENTS, JINGLES } from './music.js';
import { makeRng } from './util.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicVol = 0.6;
    this.sfxVol = 0.8;
    this.muted = false;
    this.musicOn = true;
    this.song = null;
    this.songId = null;
    this.timer = null;
  }

  /** Creates the AudioContext (must be called from a user gesture). */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    // reverb with a generated impulse response
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(2.4, 2.8);
    this.reverbOut = ctx.createGain();
    this.reverbOut.gain.value = 0.9;
    this.reverb.connect(this.reverbOut).connect(this.master);
    // feedback delay for sfx sparkle
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.18;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(this.sfxBus);
    this.noise = this.noiseBuffer();
    this.applyVolumes();
    return true;
  }

  impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  noiseBuffer() {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  setVolumes({ music, sfx, muted, musicOn }) {
    if (music !== undefined) this.musicVol = music;
    if (sfx !== undefined) this.sfxVol = sfx;
    if (muted !== undefined) this.muted = muted;
    if (musicOn !== undefined) this.musicOn = musicOn;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.musicOn ? this.musicVol : 0, t, 0.1);
    this.sfxBus.gain.setTargetAtTime(this.sfxVol, t, 0.02);
  }

  // ---- voices ----------------------------------------------------------------

  voice(time, midi, dur, inst, vel = 1, bus = this.musicBus) {
    const ctx = this.ctx;
    const I = typeof inst === 'string' ? INSTRUMENTS[inst] : inst;
    const f = mtof(midi);
    const out = ctx.createGain();
    out.gain.value = 0;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = I.q || 0.7;
    filt.frequency.setValueAtTime(I.cutoff, time);
    if (I.fenv) {
      filt.frequency.setValueAtTime(I.cutoff + I.fenv, time);
      filt.frequency.exponentialRampToValueAtTime(Math.max(80, I.cutoff), time + (I.d || 0.2) + 0.01);
    }
    filt.connect(out);
    const oscs = [];
    I.waves.forEach((w, i) => {
      const o = ctx.createOscillator();
      o.type = w;
      o.frequency.value = i === 1 && I.ratio ? f * I.ratio : f;
      if (I.detune) o.detune.value = i === 0 ? -I.detune / 2 : I.detune / 2;
      if (I.vib && dur > 0.3) {
        const lfo = ctx.createOscillator();
        const lg = ctx.createGain();
        lfo.frequency.value = I.vib;
        lg.gain.setValueAtTime(0, time);
        lg.gain.linearRampToValueAtTime(f * 0.006, time + 0.35);
        lfo.connect(lg).connect(o.frequency);
        lfo.start(time);
        lfo.stop(time + dur + I.r + 0.1);
      }
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 1 : 0.5;
      o.connect(g).connect(filt);
      o.start(time);
      o.stop(time + dur + I.r + 0.1);
      oscs.push(o);
    });
    const peak = I.gain * vel;
    const g = out.gain;
    g.setValueAtTime(0.0001, time);
    g.linearRampToValueAtTime(peak, time + I.a);
    g.linearRampToValueAtTime(peak * Math.max(0.0001, I.s), time + I.a + I.d);
    const end = time + Math.max(dur, I.a + I.d);
    g.setValueAtTime(peak * Math.max(0.0001, I.s), end);
    g.exponentialRampToValueAtTime(0.0001, end + I.r);
    out.connect(bus);
    if (I.reverb) {
      const send = ctx.createGain();
      send.gain.value = I.reverb;
      out.connect(send).connect(this.reverb);
    }
  }

  noiseHit(time, { dur = 0.1, freq = 8000, type = 'highpass', gain = 0.2, q = 0.7, bus = this.musicBus, reverb = 0 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(f).connect(g).connect(bus);
    if (reverb) {
      const s = ctx.createGain();
      s.gain.value = reverb;
      g.connect(s).connect(this.reverb);
    }
    src.start(time, Math.random() * 0.5);
    src.stop(time + dur + 0.05);
  }

  kick(time, vel = 1, bus = this.musicBus) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, time);
    o.frequency.exponentialRampToValueAtTime(42, time + 0.12);
    g.gain.setValueAtTime(0.55 * vel, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.35);
    o.connect(g).connect(bus);
    o.start(time);
    o.stop(time + 0.4);
  }

  snare(time, vel = 1) {
    this.noiseHit(time, { dur: 0.18, freq: 1800, type: 'bandpass', gain: 0.25 * vel, q: 0.6, reverb: 0.25 });
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(220, time);
    o.frequency.exponentialRampToValueAtTime(120, time + 0.1);
    g.gain.setValueAtTime(0.18 * vel, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
    o.connect(g).connect(this.musicBus);
    o.start(time);
    o.stop(time + 0.15);
  }

  hat(time, open = false, vel = 1) {
    this.noiseHit(time, { dur: open ? 0.25 : 0.045, freq: 9000, gain: 0.07 * vel });
  }

  // ---- music -----------------------------------------------------------------

  playSong(id) {
    if (!this.ensure()) return;
    if (this.songId === id && this.timer) return;
    this.stopSong();
    const def = SONGS[id];
    if (!def) return;
    this.songId = id;
    this.song = buildSong(def);
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stopSong() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.songId = null;
  }

  schedule() {
    const ctx = this.ctx;
    if (!this.song || ctx.state !== 'running') return;
    const S = this.song;
    const sixteenth = 60 / S.def.bpm / 4;
    while (this.nextTime < ctx.currentTime + 0.15) {
      if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05; // tab was hidden
      const swing = this.step % 2 ? sixteenth * (S.def.swing || 0) : 0;
      if (this.musicOn && this.musicVol > 0 && !this.muted) this.playStep(this.step, this.nextTime + swing);
      this.nextTime += sixteenth;
      this.step++;
    }
  }

  playStep(step, t) {
    const S = this.song;
    const D = S.def;
    const s16 = step % 16;
    const bar = Math.floor(step / 16);
    const phraseLen = D.prog.length;
    const section = Math.floor(bar / phraseLen) % 4; // 0 intro, 1 A, 2 B, 3 A'
    const chord = S.chords[bar % phraseLen];
    const beat = 60 / D.bpm;

    if (s16 === 0) {
      for (const n of chord) this.voice(t, n + 12, beat * 4 * 0.95, D.pad, 0.9);
    }
    const bp = D.bassPat[s16];
    if (bp === 'x') this.voice(t, chord[0] - 12, beat * 0.45, D.bass, s16 % 4 === 0 ? 1 : 0.8);
    if (D.kick[s16] === 'x' || D.kick[s16] === 'o') this.kick(t, D.kick[s16] === 'o' ? 1 : 0.85);
    if (section > 0 || bar % phraseLen >= phraseLen - 1) {
      const sn = D.snare[s16];
      if (sn === 'x' || sn === 'o') this.snare(t, sn === 'o' ? 1 : 0.7);
    }
    const hh = D.hat[s16];
    if (hh === 'x') this.hat(t, false, s16 % 4 === 0 ? 1 : 0.7);
    if (hh === 'h') this.hat(t, true);

    if (D.arp && section >= 2) {
      const n = chord[s16 % 3] + 24 + (s16 % 6 >= 3 ? 12 : 0);
      this.voice(t, n, beat * 0.2, D.arp, 0.8);
    }
    if (section === 1 || section === 3 || section === 2) {
      const mel = section === 2 ? S.melodyB : S.melodyA;
      const ev = mel[(bar % phraseLen) * 16 + s16];
      if (ev) this.voice(t, ev.note, ev.len * beat * 0.25 * 0.95, D.lead, ev.vel);
    }
  }

  /** Plays a short non-looping jingle (victory, defeat, ...). */
  jingle(id) {
    if (!this.ensure()) return;
    const J = JINGLES[id];
    if (!J) return;
    const t0 = this.ctx.currentTime + 0.05;
    const b = 60 / J.bpm / 2;
    for (const [n, at, len] of J.notes) this.voice(t0 + at * b, n, len * b, J.inst, 1.4, this.sfxBus);
    if (J.chord) {
      const last = Math.max(...J.notes.map((x) => x[1]));
      for (const n of J.chord) this.voice(t0 + last * b, n, 6 * b, 'warmPad', 1.5, this.sfxBus);
    }
  }

  // ---- sound effects -----------------------------------------------------------

  sfx(name, opt = {}) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.005;
    const bus = this.sfxBus;
    const tone = (time, f0, f1, dur, type = 'sine', gain = 0.2, send = 0.2) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, time);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, time + dur);
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gain, time + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      o.connect(g).connect(bus);
      if (send) {
        const s = ctx.createGain();
        s.gain.value = send;
        g.connect(s).connect(this.reverb);
      }
      o.start(time);
      o.stop(time + dur + 0.02);
    };
    switch (name) {
      case 'click': tone(t, 900, 700, 0.05, 'triangle', 0.12, 0); break;
      case 'select': tone(t, 660, 990, 0.08, 'triangle', 0.15, 0.1); break;
      case 'swap':
        this.noiseHit(t, { dur: 0.12, freq: 1200, type: 'bandpass', gain: 0.12, q: 2, bus });
        tone(t, 300, 520, 0.12, 'sine', 0.12, 0);
        break;
      case 'invalid':
        tone(t, 220, 180, 0.12, 'square', 0.08, 0);
        tone(t + 0.1, 180, 140, 0.15, 'square', 0.08, 0);
        break;
      case 'match': {
        // chain raises the pitch through a pentatonic ladder
        const ladder = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
        const n = 72 + ladder[Math.min(ladder.length - 1, opt.chain || 0)];
        tone(t, mtof(n), mtof(n), 0.25, 'triangle', 0.18, 0.4);
        tone(t, mtof(n + 12), mtof(n + 12), 0.18, 'sine', 0.08, 0.4);
        tone(t + 0.04, mtof(n + 7), mtof(n + 7), 0.2, 'sine', 0.07, 0.4);
        break;
      }
      case 'special':
        for (let i = 0; i < 5; i++) tone(t + i * 0.05, mtof(76 + i * 4), mtof(76 + i * 4), 0.2, 'triangle', 0.12, 0.5);
        break;
      case 'line':
        tone(t, 2400, 200, 0.35, 'sawtooth', 0.1, 0.3);
        this.noiseHit(t, { dur: 0.3, freq: 3000, type: 'bandpass', gain: 0.15, q: 1, bus });
        break;
      case 'bomb':
        tone(t, 120, 30, 0.6, 'sine', 0.5, 0.2);
        this.noiseHit(t, { dur: 0.7, freq: 900, type: 'lowpass', gain: 0.5, q: 0.5, bus, reverb: 0.5 });
        break;
      case 'prism':
        for (let i = 0; i < 12; i++) tone(t + i * 0.035, mtof(84 + (i * 5) % 24), mtof(84 + (i * 5) % 24), 0.3, 'sine', 0.08, 0.6);
        tone(t, 200, 2000, 0.6, 'sawtooth', 0.05, 0.5);
        break;
      case 'bonus':
        for (let i = 0; i < 6; i++) tone(t + i * 0.06, mtof(79 + [0, 4, 7, 12, 16, 19][i]), mtof(79 + [0, 4, 7, 12, 16, 19][i]), 0.25, 'sine', 0.12, 0.5);
        break;
      case 'life':
        [72, 76, 79, 84, 88].forEach((n, i) => tone(t + i * 0.09, mtof(n), mtof(n), 0.35, 'square', 0.07, 0.5));
        break;
      case 'heal':
        [67, 71, 74, 79].forEach((n, i) => tone(t + i * 0.07, mtof(n), mtof(n), 0.3, 'sine', 0.12, 0.6));
        break;
      case 'shield':
        tone(t, 300, 1200, 0.4, 'triangle', 0.12, 0.6);
        tone(t + 0.1, 600, 2400, 0.35, 'sine', 0.08, 0.6);
        break;
      case 'damage':
        tone(t, 200, 60, 0.4, 'sawtooth', 0.22, 0.1);
        this.noiseHit(t, { dur: 0.3, freq: 600, type: 'lowpass', gain: 0.35, bus });
        break;
      case 'explode':
        tone(t, 90, 25, 0.9, 'sine', 0.55, 0.3);
        this.noiseHit(t, { dur: 1.0, freq: 700, type: 'lowpass', gain: 0.6, bus, reverb: 0.6 });
        break;
      case 'ice':
        for (let i = 0; i < 3; i++) tone(t + i * 0.02, 2500 + Math.random() * 2500, 1800, 0.1, 'sine', 0.06, 0.4);
        this.noiseHit(t, { dur: 0.12, freq: 6000, gain: 0.12, bus });
        break;
      case 'rock':
        this.noiseHit(t, { dur: 0.25, freq: 400, type: 'lowpass', gain: 0.5, bus });
        tone(t, 110, 60, 0.2, 'triangle', 0.25, 0.1);
        break;
      case 'cage':
        tone(t, 1300, 1250, 0.3, 'square', 0.05, 0.4);
        tone(t, 1720, 1700, 0.25, 'square', 0.04, 0.4);
        this.noiseHit(t, { dur: 0.08, freq: 5000, gain: 0.1, bus });
        break;
      case 'tick': tone(t, 1800, 1800, 0.04, 'square', 0.05, 0); break;
      case 'defuse': tone(t, 800, 1600, 0.15, 'triangle', 0.12, 0.3); break;
      case 'shuffle':
        for (let i = 0; i < 10; i++) this.noiseHit(t + i * 0.04, { dur: 0.05, freq: 2000 + i * 300, type: 'bandpass', gain: 0.12, q: 3, bus });
        break;
      case 'hammer':
        tone(t, 160, 50, 0.3, 'square', 0.2, 0.1);
        this.noiseHit(t, { dur: 0.2, freq: 1500, type: 'bandpass', gain: 0.4, q: 0.8, bus });
        break;
      case 'star': tone(t, mtof(84 + (opt.n || 0) * 5), mtof(96 + (opt.n || 0) * 5), 0.4, 'triangle', 0.15, 0.6); break;
      case 'coin': tone(t, 988, 988, 0.06, 'square', 0.06, 0); tone(t + 0.06, 1319, 1319, 0.2, 'square', 0.06, 0.2); break;
      default: break;
    }
  }
}

/** Expands a song definition into chords and generated melodies. */
function buildSong(def) {
  const scale = SCALES[def.scale];
  const deg = (d, oct = 0) => def.root + scale[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct);
  const chords = def.prog.map((d) => [deg(d), deg(d + 2), deg(d + 4)]);
  const makeMelody = (seed) => {
    const rng = makeRng(seed);
    const out = [];
    const rhythms = [
      [4, 4, 4, 4], [2, 2, 4, 4, 4], [6, 2, 4, 4], [4, 2, 2, 8], [3, 3, 2, 4, 4], [8, 4, 4], [2, 2, 2, 2, 4, 4], [4, 4, 8],
    ];
    let cur = 7 + 2; // scale degree around the upper octave
    def.prog.forEach((d) => {
      const rh = rhythms[Math.floor(rng() * rhythms.length)];
      let pos = 0;
      const bar = new Array(16).fill(null);
      rh.forEach((len, i) => {
        if (pos >= 16) return;
        const strong = pos % 8 === 0;
        if (!strong && rng() > def.leadDensity + 0.35) { pos += len; return; }
        if (strong || rng() < 0.4) {
          // move to the nearest chord tone
          const tones = [d, d + 2, d + 4, d + 7, d + 9, d + 11];
          let best = tones[0];
          for (const tn of tones) if (Math.abs(tn - cur) < Math.abs(best - cur)) best = tn;
          cur = best;
        } else {
          cur += rng() < 0.5 ? -1 : 1;
          if (rng() < 0.2) cur += rng() < 0.5 ? -2 : 2;
        }
        cur = Math.max(3, Math.min(14, cur));
        bar[pos] = { note: deg(cur, def.leadOct), len: Math.min(len, 16 - pos), vel: strong ? 1 : 0.8 };
        pos += len;
        if (i === rh.length - 1) pos = 16;
      });
      out.push(...bar);
    });
    return out;
  };
  return { def, chords, melodyA: makeMelody(def.seed), melodyB: makeMelody(def.seed * 7 + 3) };
}
