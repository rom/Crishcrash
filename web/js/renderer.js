// Canvas renderer: animated level backgrounds, the board, pieces, overlays,
// particles, beams, shock waves, floating texts and screen shake.

import { SpriteBank } from './sprites.js';
import { KINDS, PALETTES } from './pieces.js';
import { THEMES } from './settings.js';
import { makeRng, rgba, clamp } from './util.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = new SpriteBank();
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.cell = 48;
    this.bx = 0;
    this.by = 0;
    this.board = null;
    this.level = null;
    this.particles = [];
    this.texts = [];
    this.beams = [];
    this.rings = [];
    this.ghosts = []; // pieces animating out of the board
    this.bgParticles = [];
    this.shake = 0;
    this.flash = 0;
    this.flashColor = '#ffffff';
    this.time = 0;
    this.settings = null;
    this.selected = null;
    this.cursor = null;
    this.showCursor = false;
    this.hint = null;
    this.hammerMode = false;
    this.bgCache = null;
    this.boardCache = null;
    this.rng = makeRng(Date.now() & 0xffff);
  }

  setSettings(s) {
    this.settings = s;
    this.theme = THEMES[s.theme] || THEMES.midnight;
    this.palette = PALETTES[s.palette] || PALETTES.classic;
    this.invalidate();
  }

  setLevel(level, board) {
    this.level = level;
    this.board = board;
    this.particles = [];
    this.texts = [];
    this.beams = [];
    this.rings = [];
    this.ghosts = [];
    this.initBgParticles();
    this.invalidate();
  }

  invalidate() {
    this.bgCache = null;
    this.boardCache = null;
    this.layout();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.dpr = dpr;
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.invalidate();
    this.initBgParticles();
  }

  layout() {
    if (!this.board) return;
    const pad = Math.min(this.w, this.h) * 0.04 + 8;
    const cw = (this.w - pad * 2) / this.board.w;
    const ch = (this.h - pad * 2) / this.board.h;
    // squares up to 96 px, more on big screens (--ui, see style.css)
    const ui = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui')) || 1;
    this.cell = Math.floor(Math.max(20, Math.min(cw, ch, 96 * ui)));
    this.bx = Math.round((this.w - this.cell * this.board.w) / 2);
    this.by = Math.round((this.h - this.cell * this.board.h) / 2);
    if (this.settings) {
      this.sprites.build(this.cell * this.dpr, this.palette, {
        symbols: this.settings.symbols || this.theme.contrast,
        retro: !!this.theme.retro,
      });
    }
  }

  cellCenter(x, y) {
    return [this.bx + (x + 0.5) * this.cell, this.by + (y + 0.5) * this.cell];
  }

  cellAt(px, py) {
    const x = Math.floor((px - this.bx) / this.cell);
    const y = Math.floor((py - this.by) / this.cell);
    if (!this.board || !this.board.playable(x, y)) return null;
    return [x, y];
  }

  // ---- background ------------------------------------------------------------

  initBgParticles() {
    this.bgParticles = [];
    if (!this.level) return;
    const q = this.settings ? { low: 0.3, medium: 0.6, high: 1 }[this.settings.particles] ?? 1 : 1;
    const type = this.level.bg.particle;
    const n = Math.round((type === 'nebula' ? 14 : type === 'gear' ? 8 : 60) * q);
    for (let i = 0; i < n; i++) this.bgParticles.push(this.newBgParticle(type, true));
  }

  newBgParticle(type, anywhere) {
    const r = this.rng;
    const p = { type, x: r() * this.w, y: anywhere ? r() * this.h : 0, s: 1 + r() * 3, a: r(), ph: r() * Math.PI * 2, v: 0.2 + r() };
    switch (type) {
      case 'bubble': p.y = anywhere ? p.y : this.h + 10; p.s = 2 + r() * 6; break;
      case 'ember': p.y = anywhere ? p.y : this.h + 5; break;
      case 'snow': p.y = anywhere ? p.y : -5; break;
      case 'gear': p.s = 30 + r() * 80; p.v = (r() - 0.5) * 0.3; break;
      case 'nebula': p.s = 80 + r() * 200; p.hue = r() * 360; break;
      default: break;
    }
    return p;
  }

  drawBackground(ctx, dt) {
    const L = this.level;
    const useLevel = !this.theme || this.theme.levelBg;
    if (!this.bgCache) {
      const c = document.createElement('canvas');
      c.width = this.canvas.width;
      c.height = this.canvas.height;
      const g = c.getContext('2d');
      const bg = L ? L.bg : { top: '#0a0a20', mid: '#20104a', bottom: '#402070', glow: '#a0f' };
      if (useLevel) {
        const lg = g.createLinearGradient(0, 0, 0, c.height);
        lg.addColorStop(0, bg.top);
        lg.addColorStop(0.55, bg.mid);
        lg.addColorStop(1, bg.bottom);
        g.fillStyle = lg;
      } else {
        g.fillStyle = this.theme.contrast ? '#000' : '#05080a';
      }
      g.fillRect(0, 0, c.width, c.height);
      if (this.theme && this.theme.tint) {
        g.fillStyle = this.theme.tint;
        g.fillRect(0, 0, c.width, c.height);
      }
      if (useLevel) {
        // vignette
        const vg = g.createRadialGradient(c.width / 2, c.height / 2, c.height * 0.2, c.width / 2, c.height / 2, c.height * 0.9);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.55)');
        g.fillStyle = vg;
        g.fillRect(0, 0, c.width, c.height);
      }
      if (this.theme && this.theme.retro) {
        g.fillStyle = 'rgba(0,255,140,0.05)';
        for (let y = 0; y < c.height; y += 4 * this.dpr) g.fillRect(0, y, c.width, this.dpr);
      }
      this.bgCache = c;
    }
    ctx.drawImage(this.bgCache, 0, 0, this.w, this.h);
    if (!L || (this.theme && this.theme.contrast)) return;

    const t = this.time / 1000;
    // slowly rotating light rays behind the board
    if (useLevel && !this.settings.reducedMotion) {
      ctx.save();
      ctx.translate(this.w / 2, this.h / 2);
      ctx.rotate(t * 0.03);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 10; i++) {
        ctx.rotate((Math.PI * 2) / 10);
        const gr = ctx.createLinearGradient(0, 0, 0, -Math.max(this.w, this.h));
        gr.addColorStop(0, rgba(L.bg.glow, 0.05));
        gr.addColorStop(1, rgba(L.bg.glow, 0));
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-80, -Math.max(this.w, this.h));
        ctx.lineTo(80, -Math.max(this.w, this.h));
        ctx.fill();
      }
      ctx.restore();
    }
    this.drawBgParticles(ctx, dt, t);
  }

  drawBgParticles(ctx, dt, t) {
    const L = this.level;
    const k = dt / 16.67;
    const glow = L.bg.glow;
    ctx.save();
    for (let i = 0; i < this.bgParticles.length; i++) {
      const p = this.bgParticles[i];
      switch (p.type) {
        case 'sparkle':
        case 'star': {
          const a = 0.3 + 0.7 * Math.abs(Math.sin(t * p.v * 2 + p.ph));
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = rgba(glow, a * 0.8);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s * 0.6, 0, Math.PI * 2);
          ctx.fill();
          if (p.s > 3.3) {
            ctx.fillRect(p.x - p.s * 2, p.y - 0.5, p.s * 4, 1);
            ctx.fillRect(p.x - 0.5, p.y - p.s * 2, 1, p.s * 4);
          }
          if (p.type === 'star' && i === 0 && (t % 7) < 1) {
            const f = (t % 7);
            ctx.strokeStyle = rgba('#ffffff', 1 - f);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(this.w * (0.2 + f * 0.6), this.h * (0.1 + f * 0.2));
            ctx.lineTo(this.w * (0.2 + f * 0.6) - 60, this.h * (0.1 + f * 0.2) - 20);
            ctx.stroke();
          }
          break;
        }
        case 'dust':
          p.x += Math.sin(t * 0.5 + p.ph) * 0.2 * k;
          p.y += Math.cos(t * 0.3 + p.ph) * 0.15 * k;
          ctx.fillStyle = rgba(glow, 0.25 + 0.25 * Math.sin(t + p.ph));
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s * 0.7, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'bubble':
          p.y -= p.v * 0.8 * k;
          p.x += Math.sin(t * 2 + p.ph) * 0.3 * k;
          if (p.y < -10) Object.assign(p, this.newBgParticle('bubble', false));
          ctx.strokeStyle = rgba(glow, 0.45);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = rgba('#ffffff', 0.4);
          ctx.beginPath();
          ctx.arc(p.x - p.s * 0.35, p.y - p.s * 0.35, p.s * 0.25, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'firefly': {
          p.x += Math.cos(t * p.v + p.ph) * 0.5 * k;
          p.y += Math.sin(t * p.v * 1.3 + p.ph) * 0.4 * k;
          const a = 0.2 + 0.8 * Math.max(0, Math.sin(t * 1.5 + p.ph));
          ctx.globalCompositeOperation = 'lighter';
          const gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.s * 4);
          gr.addColorStop(0, rgba(glow, a));
          gr.addColorStop(1, rgba(glow, 0));
          ctx.fillStyle = gr;
          ctx.fillRect(p.x - p.s * 4, p.y - p.s * 4, p.s * 8, p.s * 8);
          break;
        }
        case 'ember': {
          p.y -= p.v * 1.2 * k;
          p.x += Math.sin(t * 3 + p.ph) * 0.4 * k;
          if (p.y < -5) Object.assign(p, this.newBgParticle('ember', false));
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = rgba(glow, 0.4 + 0.4 * Math.sin(t * 6 + p.ph));
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s * 0.6, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'snow':
          p.y += p.v * 0.7 * k;
          p.x += Math.sin(t + p.ph) * 0.4 * k;
          if (p.y > this.h + 5) Object.assign(p, this.newBgParticle('snow', false));
          ctx.fillStyle = rgba('#ffffff', 0.6);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s * 0.7, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'gear':
          drawGear(ctx, p.x, p.y, p.s, t * p.v + p.ph, rgba(glow, 0.07));
          break;
        case 'nebula': {
          p.x += Math.sin(t * 0.1 + p.ph) * 0.2 * k;
          ctx.globalCompositeOperation = 'lighter';
          const gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.s);
          gr.addColorStop(0, `hsla(${p.hue + t * 5},80%,60%,0.12)`);
          gr.addColorStop(1, `hsla(${p.hue},80%,50%,0)`);
          ctx.fillStyle = gr;
          ctx.fillRect(p.x - p.s, p.y - p.s, p.s * 2, p.s * 2);
          break;
        }
        default: break;
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }

  // ---- board ------------------------------------------------------------------

  drawBoardPanel(ctx) {
    const B = this.board;
    const cs = this.cell;
    if (!this.boardCache) {
      const c = document.createElement('canvas');
      const pad = cs * 0.25;
      c.width = Math.round((B.w * cs + pad * 2) * this.dpr);
      c.height = Math.round((B.h * cs + pad * 2) * this.dpr);
      const g = c.getContext('2d');
      g.scale(this.dpr, this.dpr);
      g.translate(pad, pad);
      // outer glow / frame following the mask
      g.save();
      g.shadowColor = this.theme.accent;
      g.shadowBlur = cs * 0.4;
      g.fillStyle = this.theme.board;
      for (let y = 0; y < B.h; y++) for (let x = 0; x < B.w; x++) {
        if (!B.mask[y][x]) continue;
        roundRect(g, x * cs - 2, y * cs - 2, cs + 4, cs + 4, cs * 0.18);
        g.fill();
      }
      g.restore();
      for (let y = 0; y < B.h; y++) for (let x = 0; x < B.w; x++) {
        if (!B.mask[y][x]) continue;
        g.fillStyle = (x + y) % 2 ? this.theme.cellA : this.theme.cellB;
        roundRect(g, x * cs + 2, y * cs + 2, cs - 4, cs - 4, cs * 0.14);
        g.fill();
      }
      this.boardCache = { canvas: c, pad };
    }
    const bc = this.boardCache;
    ctx.drawImage(bc.canvas, this.bx - bc.pad, this.by - bc.pad, bc.canvas.width / this.dpr, bc.canvas.height / this.dpr);
  }

  drawPiece(ctx, p, x, y, t) {
    const cs = this.cell;
    const S = this.sprites;
    const rx = p.rx ?? x, ry = p.ry ?? y;
    const cx = this.bx + (rx + 0.5) * cs;
    const cy = this.by + (ry + 0.5) * cs;
    const scale = (p.scale ?? 1) * (p.selected ? 1.08 + Math.sin(t * 8) * 0.04 : 1);
    const alpha = p.alpha ?? 1;
    if (alpha <= 0.01 || scale <= 0.01) return;
    const squash = p.squash || 0;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy + squash * cs * 0.25);
    ctx.rotate((p.rot || 0) + (p.wiggle ? Math.sin(t * 20) * 0.12 : 0));
    ctx.scale(scale * (1 + squash), scale * (1 - squash));
    const half = cs / 2;

    if (p.type === 'rock') {
      ctx.drawImage(S.rocks[Math.max(0, Math.min(2, p.hp - 1))], -half, -half, cs, cs);
      ctx.restore();
      return;
    }
    if (p.type === 'bonus') {
      const bob = Math.sin(t * 3 + p.id) * cs * 0.04;
      ctx.rotate(Math.sin(t * 2 + p.id) * 0.08);
      ctx.drawImage(S.bonus[p.bonus], -half, -half + bob, cs, cs);
      ctx.restore();
      return;
    }
    if (p.special === 'bomb' || p.special === 'prism') {
      const g = p.special === 'prism' ? S.whiteGlow : S.glows[p.kind] || S.whiteGlow;
      const gs = cs * (1.25 + Math.sin(t * 5 + p.id) * 0.12);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * 0.7;
      ctx.drawImage(g, -gs / 2, -gs / 2, gs, gs);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = alpha;
    }
    if (p.special === 'prism') {
      ctx.rotate(t * 1.5);
      ctx.drawImage(S.prism, -half, -half, cs, cs);
      ctx.restore();
      return;
    }
    const spr = S.kinds[p.kind];
    if (spr) ctx.drawImage(spr, -half, -half, cs, cs);
    if (p.flash) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = p.flash;
      ctx.drawImage(spr, -half, -half, cs, cs);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = alpha;
    }
    if (p.special === 'lineH' || p.special === 'lineV') {
      ctx.save();
      if (p.special === 'lineV') ctx.rotate(Math.PI / 2);
      const pulse = 0.6 + 0.4 * Math.sin(t * 8 + p.id);
      ctx.globalCompositeOperation = 'lighter';
      for (const off of [-0.13, 0.13]) {
        const gr = ctx.createLinearGradient(-half, 0, half, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(0.5, `rgba(255,255,255,${0.85 * pulse})`);
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(-half * 0.95, off * cs - cs * 0.035, cs * 0.95, cs * 0.07);
      }
      ctx.fillStyle = `rgba(255,255,255,${pulse})`;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(dir * half * 0.98, 0);
        ctx.lineTo(dir * half * 0.72, -cs * 0.1);
        ctx.lineTo(dir * half * 0.72, cs * 0.1);
        ctx.fill();
      }
      ctx.restore();
    }
    if (p.special === 'bomb') {
      ctx.save();
      ctx.rotate(t * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = cs * 0.04;
      ctx.setLineDash([cs * 0.08, cs * 0.06]);
      ctx.beginPath();
      ctx.arc(0, 0, cs * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (p.timer > 0) this.drawTimer(ctx, p, cs, t);
    ctx.restore();
    if (p.caged) ctx.drawImage(S.cage, cx - half, cy - half, cs, cs);
  }

  drawTimer(ctx, p, cs, t) {
    const danger = p.timer <= 3;
    const r = cs * 0.17;
    const x = cs * 0.28, y = cs * 0.28;
    ctx.save();
    if (danger) ctx.scale(1 + Math.sin(t * 12) * 0.06, 1 + Math.sin(t * 12) * 0.06);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = danger ? '#d0021b' : '#222';
    ctx.fill();
    ctx.lineWidth = cs * 0.03;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(cs * 0.2)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.timer), x, y + cs * 0.01);
    // fuse spark
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgba(255,${150 + Math.random() * 100},0,0.9)`;
    ctx.beginPath();
    ctx.arc(x + r * 0.7, y - r * 0.9, cs * (0.03 + Math.random() * 0.03), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBoard(ctx, t) {
    const B = this.board;
    const cs = this.cell;
    this.drawBoardPanel(ctx);
    // clip pieces to the board area (spawned pieces slide in from above)
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.bx - cs * 0.3, this.by - 1, B.w * cs + cs * 0.6, B.h * cs + cs * 0.3);
    ctx.clip();
    for (let y = 0; y < B.h; y++) {
      for (let x = 0; x < B.w; x++) {
        const p = B.cells[y][x];
        if (p) this.drawPiece(ctx, p, x, y, t);
      }
    }
    for (const g of this.ghosts) this.drawPiece(ctx, g, g.gx, g.gy, t);
    ctx.restore();
    // ice overlays
    for (let y = 0; y < B.h; y++) for (let x = 0; x < B.w; x++) {
      const n = B.ice[y][x];
      if (n > 0) ctx.drawImage(this.sprites.ice[n - 1], this.bx + x * cs, this.by + y * cs, cs, cs);
    }
    // selection, cursor, hint
    if (this.selected) this.drawCellFrame(ctx, this.selected, this.theme.accent, 0.9 + Math.sin(t * 8) * 0.1, false);
    if (this.showCursor && this.cursor) this.drawCellFrame(ctx, this.cursor, '#ffffff', 0.85, true);
    if (this.hammerMode && this.cursor) this.drawCellFrame(ctx, this.cursor, '#ff5555', 0.9, true);
  }

  drawCellFrame(ctx, [x, y], color, a, dashed) {
    const cs = this.cell;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, cs * 0.06);
    ctx.shadowColor = color;
    ctx.shadowBlur = cs * 0.3;
    if (dashed) ctx.setLineDash([cs * 0.15, cs * 0.1]);
    roundRect(ctx, this.bx + x * cs + 3, this.by + y * cs + 3, cs - 6, cs - 6, cs * 0.16);
    ctx.stroke();
    ctx.restore();
  }

  // ---- effects -----------------------------------------------------------------

  quality() {
    return { low: 0.35, medium: 0.65, high: 1 }[this.settings?.particles] ?? 1;
  }

  burst(x, y, color, n = 14, { speed = 1, type = 'spark', size = 1 } = {}) {
    if (this.settings?.reducedMotion) n = Math.ceil(n / 3);
    n = Math.ceil(n * this.quality());
    const [cx, cy] = this.cellCenter(x, y);
    const cs = this.cell;
    for (let i = 0; i < n; i++) {
      const a = this.rng() * Math.PI * 2;
      const v = (0.5 + this.rng() * 1.5) * cs * 0.09 * speed;
      this.particles.push({
        type, x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (type === 'shard' ? cs * 0.04 : 0),
        life: 0, max: 500 + this.rng() * 500, size: (2 + this.rng() * 4) * size * (cs / 50), color,
        rot: this.rng() * 6, vr: (this.rng() - 0.5) * 0.3, g: type === 'shard' || type === 'confetti' ? 0.25 : 0.03,
      });
    }
  }

  confetti(n = 120) {
    const cols = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#af52de', '#ff2d92', '#ffffff'];
    n = Math.ceil(n * this.quality());
    for (let i = 0; i < n; i++) {
      this.particles.push({
        type: 'confetti', x: this.rng() * this.w, y: -20 - this.rng() * this.h * 0.5, vx: (this.rng() - 0.5) * 3, vy: 1 + this.rng() * 3,
        life: 0, max: 3500, size: 4 + this.rng() * 5, color: cols[i % cols.length], rot: this.rng() * 6, vr: (this.rng() - 0.5) * 0.4, g: 0.03,
      });
    }
  }

  text(x, y, str, color = '#fff', size = 1) {
    const [cx, cy] = this.cellCenter(x, y);
    this.texts.push({ x: cx, y: cy, str, color, size, life: 0, max: 1100 });
  }

  bigText(str, color = '#fff') {
    // only one headline at a time: a newer one replaces the previous
    this.texts = this.texts.filter((t) => !t.big);
    this.texts.push({ x: this.w / 2, y: this.h / 2, str, color, size: 2.6, life: 0, max: 1400, big: true });
  }

  beam(type, index, color = '#ffffff') {
    this.beams.push({ type, index, color, life: 0, max: 450 });
  }

  ring(x, y, color = '#ffffff', maxR = 2.5) {
    const [cx, cy] = this.cellCenter(x, y);
    this.rings.push({ x: cx, y: cy, color, life: 0, max: 600, maxR: maxR * this.cell });
  }

  shakeIt(amount) {
    if (this.settings?.screenShake && !this.settings.reducedMotion) this.shake = Math.max(this.shake, amount);
  }

  flashIt(a = 0.6, color = '#ffffff') {
    if (this.settings?.reducedMotion) a *= 0.3;
    this.flash = Math.max(this.flash, a);
    this.flashColor = color;
  }

  colorOf(kind) {
    return kind >= 0 ? this.palette[kind] : '#ffffff';
  }

  drawEffects(ctx, dt) {
    const k = dt / 16.67;
    const cs = this.cell;
    // beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life += dt;
      const f = b.life / b.max;
      if (f >= 1) { this.beams.splice(i, 1); continue; }
      const a = 1 - f;
      const th = cs * (0.9 - f * 0.7);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (b.type === 'row') {
        const y = this.by + (b.index + 0.5) * cs;
        const gr = ctx.createLinearGradient(0, y - th / 2, 0, y + th / 2);
        gr.addColorStop(0, rgba(b.color, 0));
        gr.addColorStop(0.5, rgba(b.color, a));
        gr.addColorStop(1, rgba(b.color, 0));
        ctx.fillStyle = gr;
        ctx.fillRect(this.bx - cs, y - th / 2, this.board.w * cs + cs * 2, th);
        ctx.fillStyle = rgba('#ffffff', a);
        ctx.fillRect(this.bx - cs, y - th * 0.08, this.board.w * cs + cs * 2, th * 0.16);
      } else {
        const x = this.bx + (b.index + 0.5) * cs;
        const gr = ctx.createLinearGradient(x - th / 2, 0, x + th / 2, 0);
        gr.addColorStop(0, rgba(b.color, 0));
        gr.addColorStop(0.5, rgba(b.color, a));
        gr.addColorStop(1, rgba(b.color, 0));
        ctx.fillStyle = gr;
        ctx.fillRect(x - th / 2, this.by - cs, th, this.board.h * cs + cs * 2);
        ctx.fillStyle = rgba('#ffffff', a);
        ctx.fillRect(x - th * 0.08, this.by - cs, th * 0.16, this.board.h * cs + cs * 2);
      }
      ctx.restore();
    }
    // rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dt;
      const f = r.life / r.max;
      if (f >= 1) { this.rings.splice(i, 1); continue; }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(r.color, 1 - f);
      ctx.lineWidth = cs * 0.25 * (1 - f) + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.maxR * Math.sqrt(f), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // particles
    ctx.save();
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.max || p.y > this.h + 40) { this.particles.splice(i, 1); continue; }
      p.vy += p.g * k;
      p.vx *= p.type === 'confetti' ? 0.995 : 0.97;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      const a = 1 - p.life / p.max;
      if (p.type === 'spark' || p.type === 'star') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgba(p.color.startsWith('#') ? p.color : '#ffffff', a);
        if (p.type === 'star') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          const s = p.size * 1.6;
          ctx.beginPath();
          ctx.moveTo(0, -s); ctx.quadraticCurveTo(0, 0, s, 0); ctx.quadraticCurveTo(0, 0, 0, s);
          ctx.quadraticCurveTo(0, 0, -s, 0); ctx.quadraticCurveTo(0, 0, 0, -s);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.4 + a * 0.6), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = p.color;
        if (p.type === 'confetti') ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        else {
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.lineTo(p.size * 0.8, p.size * 0.6);
          ctx.lineTo(-p.size * 0.7, p.size * 0.5);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.restore();
    // floating texts
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const tx = this.texts[i];
      tx.life += dt;
      const f = tx.life / tx.max;
      if (f >= 1) { this.texts.splice(i, 1); continue; }
      const sz = Math.round(cs * 0.42 * tx.size * (tx.big ? 0.6 + Math.min(1, f * 6) * 0.4 : 1));
      ctx.save();
      ctx.globalAlpha = f < 0.75 ? 1 : 1 - (f - 0.75) / 0.25;
      ctx.font = `900 ${sz}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const y = tx.y - (tx.big ? 0 : f * cs * 1.2);
      ctx.lineWidth = Math.max(3, sz * 0.14);
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineJoin = 'round';
      ctx.strokeText(tx.str, tx.x, y);
      const gr = ctx.createLinearGradient(0, y - sz / 2, 0, y + sz / 2);
      gr.addColorStop(0, '#ffffff');
      gr.addColorStop(1, tx.color);
      ctx.fillStyle = gr;
      ctx.fillText(tx.str, tx.x, y);
      ctx.restore();
    }
  }

  // ---- frame -------------------------------------------------------------------

  frame(dt) {
    this.time += dt;
    const ctx = this.ctx;
    const t = this.time / 1000;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = !(this.theme && this.theme.retro);
    let sx = 0, sy = 0;
    if (this.shake > 0.1) {
      sx = (this.rng() - 0.5) * this.shake;
      sy = (this.rng() - 0.5) * this.shake;
      this.shake *= Math.pow(0.88, dt / 16.67);
    } else this.shake = 0;
    this.drawBackground(ctx, dt);
    if (!this.board) return;
    ctx.save();
    ctx.translate(sx, sy);
    this.drawBoard(ctx, t);
    this.drawEffects(ctx, dt);
    ctx.restore();
    if (this.flash > 0.01) {
      ctx.fillStyle = rgba(this.flashColor, clamp(this.flash, 0, 1));
      ctx.fillRect(0, 0, this.w, this.h);
      this.flash *= Math.pow(0.9, dt / 16.67);
    }
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawGear(ctx, x, y, r, rot, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = color;
  ctx.beginPath();
  const teeth = 12;
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2;
    const rr = i % 2 ? r : r * 0.82;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  ctx.restore();
}

export { KINDS };
