// Application entry point: loads configuration and settings, wires the
// renderer, audio, game controller, input and UI, and runs the frame loop.

import { Renderer } from './renderer.js';
import { AudioEngine } from './audio.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { Input } from './input.js';
import { loadSettings, saveSettings, THEMES } from './settings.js';
import { api } from './api.js';
import { pickLang, setLang, t } from './i18n.js';
import { mountFlags } from './flags.js';

class App {
  constructor() {
    this.config = { topN: 10, maxNameLength: 16 };
    this.settings = loadSettings();
    setLang(pickLang(this.settings.lang)); // before the page is filled in
  }

  async boot() {
    try {
      this.config = { ...this.config, ...(await api.config()) };
    } catch {
      /* offline: keep defaults */
    }
    // server defaults apply only when the player has not chosen yet
    this.settings = loadSettings({ difficulty: this.config.defaultDifficulty || 'normal', theme: this.config.defaultTheme || 'midnight' });
    if (this.config.motd) document.getElementById('motd').textContent = this.config.motd;
    document.getElementById('version').textContent = this.config.version ? `v${this.config.version}` : '';

    this.canvas = document.getElementById('game');
    this.renderer = new Renderer(this.canvas);
    this.audio = new AudioEngine();
    this.ui = new UI(this);
    this.game = new Game({ renderer: this.renderer, audio: this.audio, ui: this.ui, settings: this.settings });
    this.applySettings();
    mountFlags((lang) => this.updateSettings({ lang }));

    this.input = new Input(this.canvas, {
      cellAt: (x, y) => this.renderer.cellAt(x, y),
      cellSize: () => this.renderer.cell,
      onTap: (c) => { this.renderer.showCursor = false; this.game.tap(c); },
      onDrag: (a, b) => { this.renderer.showCursor = false; this.game.drag(a, b); },
      onHover: (c) => { if (this.game.mode === 'hammer' && c) this.renderer.cursor = c; },
      onAction: (a) => this.onAction(a),
      captureKey: (e) => (this.ui.keyCapture ? this.ui.keyCapture(e) : false),
    }, () => this.settings.keys);

    // audio needs a user gesture
    const unlock = () => {
      if (this.audio.ensure()) {
        this.audio.setVolumes({ music: this.settings.musicVolume, sfx: this.settings.sfxVolume, muted: this.settings.muted, musicOn: this.settings.musicOn });
        if (this.game.state === 'menu') this.audio.playSong('menu');
      }
    };
    window.addEventListener('pointerdown', unlock, { once: false, passive: true });
    window.addEventListener('keydown', unlock, { once: false });

    const ro = new ResizeObserver(() => this.renderer.resize());
    ro.observe(this.canvas);
    this.renderer.resize();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.game.state === 'playing' && !this.game.paused && !this.game.busy) this.ui.togglePause();
    });

    this.ui.showTitle();
    this.last = performance.now();
    this.fps = { n: 0, t: 0, v: 0 };
    requestAnimationFrame((t) => this.loop(t));
    document.body.classList.add('ready');
  }

  onAction(a) {
    if (a === 'pause' && this.ui.closeTopModal()) return true;
    if (this.ui.modalStack.length && a !== 'mute' && a !== 'music') return false;
    return this.game.action(a);
  }

  loop(now) {
    const dt = Math.min(64, now - this.last);
    this.last = now;
    this.game.update(dt);
    this.renderer.frame(this.game.paused ? 0 : dt);
    if (this.settings.showFps) {
      this.fps.n++;
      this.fps.t += dt;
      if (this.fps.t > 500) {
        this.fps.v = Math.round((this.fps.n * 1000) / this.fps.t);
        this.fps.n = 0;
        this.fps.t = 0;
        document.getElementById('fps').textContent = `${this.fps.v} fps`;
      }
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  sfx(name, opt) {
    this.audio.ensure();
    this.audio.sfx(name, opt);
  }

  startGame(difficulty, level) {
    this.ui.closeAllModals();
    this.ui.hideTitle();
    this.audio.ensure();
    this.game.newGame(difficulty, level);
  }

  updateSettings(patch) {
    Object.assign(this.settings, patch);
    saveSettings(this.settings);
    this.applySettings();
  }

  applySettings() {
    const s = this.settings;
    document.documentElement.dataset.theme = THEMES[s.theme] ? s.theme : 'midnight';
    document.documentElement.classList.toggle('reduced-motion', !!s.reducedMotion);
    document.getElementById('fps').hidden = !s.showFps;
    this.renderer.setSettings(s);
    this.game.applySettings(s);
    this.audio.setVolumes({ music: s.musicVolume, sfx: s.sfxVolume, muted: s.muted, musicOn: s.musicOn });
    const mute = document.getElementById('btn-mute');
    mute.classList.toggle('off', !!s.muted);
    mute.setAttribute('aria-pressed', String(!!s.muted));
    this.ui.iconCache?.clear();
    if (this.game.board) this.game.updateHud();
  }
}

const app = new App();
// test / debugging hook, only with ?debug in the URL
if (new URLSearchParams(location.search).has('debug')) window.__app = app;
window.addEventListener('DOMContentLoaded', () => {
  app.boot().catch((e) => {
    console.error(e);
    document.body.textContent = t('Failed to start: {error}', { error: e.message });
  });
});
