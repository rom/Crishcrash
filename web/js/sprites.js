// Procedural, resolution independent sprites. Every piece is painted with
// canvas 2D paths and gradients into an offscreen canvas once per cell size,
// palette and theme, then blitted by the renderer.

import { KINDS, BONUSES } from './pieces.js';
import { makeRng, shade, rgba } from './util.js';

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = Math.max(4, Math.round(size));
  return c;
}

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function ngon(n, r, rot = 0, sx = 1, sy = 1) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * r * sx, Math.sin(a) * r * sy]);
  }
  return pts;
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

// light comes from the upper left
function facetShade(base, nx, ny) {
  const l = -(nx * -0.6 + ny * -0.8);
  return shade(base, l > 0 ? -0.45 * l : 0.5 * -l);
}

function dropShadow(ctx, s) {
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = s * 0.08;
  ctx.shadowOffsetY = s * 0.04;
}
function noShadow(ctx) {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function specular(ctx, x, y, rx, ry, a = 0.75, rot = -0.5) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.scale(1, ry / rx);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function sparkle(ctx, x, y, r, a = 1) {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}

/** Faceted gem from an outer and inner polygon (same vertex count). */
function facetGem(ctx, s, base, outer, inner) {
  dropShadow(ctx, s);
  poly(ctx, outer);
  ctx.fillStyle = shade(base, -0.35);
  ctx.fill();
  noShadow(ctx);
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const a = outer[i], b = outer[(i + 1) % n], c = inner[(i + 1) % n], d = inner[i];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const len = Math.hypot(mx, my) || 1;
    poly(ctx, [a, b, c, d]);
    ctx.fillStyle = facetShade(base, mx / len, my / len);
    ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.18);
    ctx.lineWidth = s * 0.008;
    ctx.stroke();
  }
  poly(ctx, inner);
  const g = ctx.createLinearGradient(-s * 0.2, -s * 0.2, s * 0.2, s * 0.25);
  g.addColorStop(0, shade(base, 0.45));
  g.addColorStop(0.55, base);
  g.addColorStop(1, shade(base, -0.2));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba('#ffffff', 0.35);
  ctx.lineWidth = s * 0.01;
  ctx.stroke();
  poly(ctx, outer);
  ctx.strokeStyle = shade(base, -0.6);
  ctx.lineWidth = s * 0.018;
  ctx.stroke();
}

const PAINTERS = {
  octagon(ctx, s, base) {
    const r = s * 0.42;
    facetGem(ctx, s, base, ngon(8, r, Math.PI / 8), ngon(8, r * 0.56, Math.PI / 8));
    specular(ctx, -s * 0.1, -s * 0.15, s * 0.14, s * 0.06);
    sparkle(ctx, -s * 0.16, -s * 0.18, s * 0.06);
  },
  emerald(ctx, s, base) {
    const w = s * 0.36, h = s * 0.43, c = s * 0.11;
    const oct = (W, H, C) => [[-W + C, -H], [W - C, -H], [W, -H + C], [W, H - C], [W - C, H], [-W + C, H], [-W, H - C], [-W, -H + C]];
    facetGem(ctx, s, base, oct(w, h, c), oct(w * 0.62, h * 0.7, c * 0.6));
    // step cut lines
    poly(ctx, oct(w * 0.8, h * 0.85, c * 0.8));
    ctx.strokeStyle = rgba('#ffffff', 0.25);
    ctx.lineWidth = s * 0.008;
    ctx.stroke();
    specular(ctx, -s * 0.08, -s * 0.18, s * 0.12, s * 0.05, 0.7, -0.2);
  },
  diamond(ctx, s, base) {
    const r = s * 0.44;
    const outer = [[-r * 0.95, -r * 0.3], [-r * 0.55, -r * 0.78], [r * 0.55, -r * 0.78], [r * 0.95, -r * 0.3], [0, r * 0.98]];
    dropShadow(ctx, s);
    poly(ctx, outer);
    ctx.fillStyle = shade(base, -0.3);
    ctx.fill();
    noShadow(ctx);
    // crown facets
    const crown = [[-r * 0.95, -r * 0.3], [-r * 0.55, -r * 0.78], [-r * 0.25, -r * 0.3], [0, -r * 0.78], [r * 0.25, -r * 0.3], [r * 0.55, -r * 0.78], [r * 0.95, -r * 0.3]];
    const tris = [[0, 1, 2], [1, 3, 2], [2, 3, 4], [3, 5, 4], [4, 5, 6]];
    tris.forEach((t, i) => {
      poly(ctx, t.map((k) => crown[k]));
      ctx.fillStyle = shade(base, i % 2 ? 0.45 : 0.15 - i * 0.05);
      ctx.fill();
    });
    // pavilion facets
    const tip = [0, r * 0.98];
    const pav = [[-r * 0.95, -r * 0.3], [-r * 0.25, -r * 0.3], [r * 0.25, -r * 0.3], [r * 0.95, -r * 0.3]];
    for (let i = 0; i < 3; i++) {
      poly(ctx, [pav[i], pav[i + 1], tip]);
      ctx.fillStyle = shade(base, [-0.1, 0.25, -0.4][i]);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.2);
      ctx.lineWidth = s * 0.008;
      ctx.stroke();
    }
    poly(ctx, outer);
    ctx.strokeStyle = shade(base, -0.6);
    ctx.lineWidth = s * 0.018;
    ctx.stroke();
    sparkle(ctx, -s * 0.12, -s * 0.24, s * 0.07);
  },
  crystal(ctx, s, base) {
    dropShadow(ctx, s);
    const shard = (cx, w, h, tilt) => {
      ctx.save();
      ctx.translate(cx, s * 0.4);
      ctx.rotate(tilt);
      const pts = [[-w, 0], [-w, -h], [0, -h - w * 1.3], [w, -h], [w, 0]];
      poly(ctx, pts);
      ctx.fillStyle = shade(base, -0.3);
      ctx.fill();
      noShadow(ctx);
      poly(ctx, [[-w, 0], [-w, -h], [0, -h - w * 1.3], [0, 0]]);
      ctx.fillStyle = shade(base, 0.3);
      ctx.fill();
      poly(ctx, [[0, 0], [0, -h - w * 1.3], [w, -h], [w, 0]]);
      const g = ctx.createLinearGradient(0, 0, w, -h);
      g.addColorStop(0, shade(base, -0.35));
      g.addColorStop(1, base);
      ctx.fillStyle = g;
      ctx.fill();
      poly(ctx, pts);
      ctx.strokeStyle = shade(base, -0.65);
      ctx.lineWidth = s * 0.015;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-w * 0.55, -h * 0.1);
      ctx.lineTo(-w * 0.55, -h * 0.9);
      ctx.strokeStyle = rgba('#ffffff', 0.6);
      ctx.lineWidth = s * 0.02;
      ctx.stroke();
      ctx.restore();
    };
    shard(-s * 0.2, s * 0.1, s * 0.4, -0.38);
    shard(s * 0.2, s * 0.1, s * 0.38, 0.38);
    shard(0, s * 0.14, s * 0.52, 0);
    // base rock
    ctx.beginPath();
    ctx.ellipse(0, s * 0.4, s * 0.32, s * 0.07, 0, 0, Math.PI * 2);
    ctx.fillStyle = shade(base, -0.7);
    ctx.fill();
    sparkle(ctx, -s * 0.05, -s * 0.28, s * 0.06);
  },
  boulder(ctx, s, base) {
    const rng = makeRng(42);
    const pts = [];
    const n = 11;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = s * (0.38 + rng() * 0.06);
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.92 + s * 0.02]);
    }
    dropShadow(ctx, s);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.quadraticCurveTo(p[0], p[1], mx, my);
    }
    ctx.quadraticCurveTo(pts[0][0], pts[0][1], (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
    ctx.closePath();
    const g = ctx.createRadialGradient(-s * 0.15, -s * 0.18, s * 0.05, 0, 0, s * 0.48);
    g.addColorStop(0, shade(base, 0.45));
    g.addColorStop(0.5, base);
    g.addColorStop(1, shade(base, -0.6));
    ctx.fillStyle = g;
    ctx.fill();
    noShadow(ctx);
    ctx.save();
    ctx.clip();
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = rng() < 0.5 ? rgba('#000000', 0.18) : rgba('#ffffff', 0.18);
      ctx.beginPath();
      ctx.arc((rng() - 0.5) * s * 0.8, (rng() - 0.5) * s * 0.8, s * (0.008 + rng() * 0.02), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = rgba('#000000', 0.35);
    ctx.lineWidth = s * 0.014;
    ctx.beginPath();
    ctx.moveTo(s * 0.05, -s * 0.1);
    ctx.lineTo(s * 0.14, s * 0.02);
    ctx.lineTo(s * 0.1, s * 0.16);
    ctx.moveTo(s * 0.14, s * 0.02);
    ctx.lineTo(s * 0.25, s * 0.05);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = shade(base, -0.7);
    ctx.lineWidth = s * 0.016;
    ctx.stroke();
    specular(ctx, -s * 0.14, -s * 0.18, s * 0.12, s * 0.06, 0.55);
  },
  ingot(ctx, s, base) {
    const top = [[-s * 0.26, -s * 0.2], [s * 0.26, -s * 0.2], [s * 0.36, s * 0.0], [-s * 0.36, s * 0.0]];
    const front = [[-s * 0.36, 0], [s * 0.36, 0], [s * 0.42, s * 0.28], [-s * 0.42, s * 0.28]];
    dropShadow(ctx, s);
    poly(ctx, [top[0], top[1], top[2], front[2], front[3], top[3]]);
    ctx.fillStyle = shade(base, -0.4);
    ctx.fill();
    noShadow(ctx);
    poly(ctx, top);
    let g = ctx.createLinearGradient(0, -s * 0.2, 0, 0);
    g.addColorStop(0, shade(base, 0.6));
    g.addColorStop(1, shade(base, 0.1));
    ctx.fillStyle = g;
    ctx.fill();
    poly(ctx, front);
    g = ctx.createLinearGradient(-s * 0.4, 0, s * 0.4, s * 0.28);
    g.addColorStop(0, shade(base, 0.2));
    g.addColorStop(0.45, base);
    g.addColorStop(0.5, shade(base, 0.5));
    g.addColorStop(0.58, base);
    g.addColorStop(1, shade(base, -0.45));
    ctx.fillStyle = g;
    ctx.fill();
    // stamp
    ctx.strokeStyle = shade(base, -0.35);
    ctx.lineWidth = s * 0.012;
    roundRect(ctx, -s * 0.14, s * 0.06, s * 0.28, s * 0.15, s * 0.03);
    ctx.stroke();
    ctx.fillStyle = shade(base, -0.4);
    ctx.font = `bold ${Math.round(s * 0.1)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('999', 0, s * 0.14);
    poly(ctx, [top[0], top[1], top[2], front[2], front[3], top[3]]);
    ctx.strokeStyle = shade(base, -0.65);
    ctx.lineWidth = s * 0.016;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-s * 0.2, -s * 0.16);
    ctx.lineTo(s * 0.1, -s * 0.16);
    ctx.strokeStyle = rgba('#ffffff', 0.8);
    ctx.lineWidth = s * 0.02;
    ctx.stroke();
    sparkle(ctx, s * 0.22, -s * 0.16, s * 0.06);
  },
  pebble(ctx, s, base) {
    dropShadow(ctx, s);
    ctx.beginPath();
    ctx.ellipse(0, s * 0.02, s * 0.4, s * 0.34, -0.25, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(-s * 0.12, -s * 0.12, s * 0.03, 0, 0, s * 0.45);
    g.addColorStop(0, shade(base, 0.55));
    g.addColorStop(0.6, base);
    g.addColorStop(1, shade(base, -0.55));
    ctx.fillStyle = g;
    ctx.fill();
    noShadow(ctx);
    ctx.save();
    ctx.clip();
    const rng = makeRng(7);
    ctx.strokeStyle = rgba('#1c2b2b', 0.45);
    for (let i = 0; i < 6; i++) {
      ctx.lineWidth = s * (0.006 + rng() * 0.01);
      ctx.beginPath();
      let x = (rng() - 0.5) * s * 0.8, y = (rng() - 0.5) * s * 0.7;
      ctx.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        x += (rng() - 0.5) * s * 0.3;
        y += (rng() - 0.5) * s * 0.3;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.ellipse(0, s * 0.02, s * 0.4, s * 0.34, -0.25, 0, Math.PI * 2);
    ctx.strokeStyle = shade(base, -0.65);
    ctx.lineWidth = s * 0.016;
    ctx.stroke();
    specular(ctx, -s * 0.13, -s * 0.13, s * 0.16, s * 0.08, 0.85, -0.6);
  },
  orb(ctx, s, base) {
    dropShadow(ctx, s);
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.39, 0, Math.PI * 2);
    let g = ctx.createLinearGradient(0, -s * 0.4, 0, s * 0.4);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, shade(base, -0.1));
    g.addColorStop(0.5, shade(base, -0.65));
    g.addColorStop(0.62, shade(base, -0.2));
    g.addColorStop(1, shade(base, 0.3));
    ctx.fillStyle = g;
    ctx.fill();
    noShadow(ctx);
    g = ctx.createRadialGradient(0, 0, s * 0.25, 0, 0, s * 0.4);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = shade(base, -0.7);
    ctx.lineWidth = s * 0.016;
    ctx.stroke();
    specular(ctx, -s * 0.12, -s * 0.2, s * 0.15, s * 0.07, 0.95, -0.4);
    specular(ctx, s * 0.12, s * 0.22, s * 0.1, s * 0.04, 0.35, -0.4);
    sparkle(ctx, -s * 0.18, -s * 0.2, s * 0.07);
  },
};

// ---- bonus item painters ----------------------------------------------------

function circle(ctx, x, y, r, fill, stroke, lw) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

function ball(ctx, x, y, r, base) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, shade(base, 0.5));
  g.addColorStop(0.6, base);
  g.addColorStop(1, shade(base, -0.5));
  circle(ctx, x, y, r, g, shade(base, -0.6), r * 0.08);
}

function leaf(ctx, x, y, len, rot, col = '#3fae3f') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.35, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.35, 0, 0);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.strokeStyle = shade(col, -0.5);
  ctx.lineWidth = len * 0.06;
  ctx.stroke();
  ctx.restore();
}

function star(ctx, x, y, r1, r2, n = 5, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1;
    const a = rot + (i / (n * 2)) * Math.PI * 2;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

function cookieBase(ctx, s, base, r = 0.36) {
  ctx.beginPath();
  const rng = makeRng(3);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const rr = s * r * (0.94 + rng() * 0.08);
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(-s * 0.1, -s * 0.1, s * 0.05, 0, 0, s * r);
  g.addColorStop(0, shade(base, 0.35));
  g.addColorStop(1, shade(base, -0.3));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = shade(base, -0.55);
  ctx.lineWidth = s * 0.015;
  ctx.stroke();
}

const BONUS_PAINTERS = {
  cherry(ctx, s) {
    ctx.strokeStyle = '#4c7a2a'; ctx.lineWidth = s * 0.03; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-s * 0.15, s * 0.1); ctx.quadraticCurveTo(-s * 0.05, -s * 0.2, s * 0.06, -s * 0.33); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(s * 0.17, s * 0.12); ctx.quadraticCurveTo(s * 0.12, -s * 0.15, s * 0.06, -s * 0.33); ctx.stroke();
    leaf(ctx, s * 0.06, -s * 0.33, s * 0.22, -0.3);
    ball(ctx, -s * 0.16, s * 0.18, s * 0.15, '#e0123a');
    ball(ctx, s * 0.17, s * 0.2, s * 0.15, '#c80f33');
  },
  strawberry(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.4);
    ctx.bezierCurveTo(-s * 0.42, s * 0.05, -s * 0.35, -s * 0.28, 0, -s * 0.22);
    ctx.bezierCurveTo(s * 0.35, -s * 0.28, s * 0.42, s * 0.05, 0, s * 0.4);
    const g = ctx.createRadialGradient(-s * 0.1, -s * 0.08, s * 0.03, 0, 0, s * 0.4);
    g.addColorStop(0, '#ff6b81'); g.addColorStop(1, '#b0001e');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#6d0012'; ctx.lineWidth = s * 0.015; ctx.stroke();
    const rng = makeRng(9);
    for (let i = 0; i < 14; i++) {
      const x = (rng() - 0.5) * s * 0.45, y = -s * 0.1 + rng() * s * 0.4;
      if (Math.abs(x) > s * (0.3 - (y + s * 0.1) * 0.5)) continue;
      ctx.fillStyle = '#ffe680';
      ctx.beginPath(); ctx.ellipse(x, y, s * 0.012, s * 0.02, 0, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 5; i++) leaf(ctx, 0, -s * 0.22, s * 0.16, -Math.PI / 2 + (i - 2) * 0.6, '#2fa84f');
  },
  apple(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.2);
    ctx.bezierCurveTo(s * 0.25, -s * 0.38, s * 0.48, -s * 0.1, s * 0.33, s * 0.2);
    ctx.bezierCurveTo(s * 0.22, s * 0.42, s * 0.05, s * 0.38, 0, s * 0.33);
    ctx.bezierCurveTo(-s * 0.05, s * 0.38, -s * 0.22, s * 0.42, -s * 0.33, s * 0.2);
    ctx.bezierCurveTo(-s * 0.48, -s * 0.1, -s * 0.25, -s * 0.38, 0, -s * 0.2);
    const g = ctx.createRadialGradient(-s * 0.12, -s * 0.08, s * 0.03, 0, 0, s * 0.42);
    g.addColorStop(0, '#ff7a6b'); g.addColorStop(0.6, '#e8221b'); g.addColorStop(1, '#8a0b06');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#5c0703'; ctx.lineWidth = s * 0.015; ctx.stroke();
    ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = s * 0.035; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, -s * 0.18); ctx.lineTo(s * 0.03, -s * 0.36); ctx.stroke();
    leaf(ctx, s * 0.03, -s * 0.3, s * 0.2, -0.4);
    specular(ctx, -s * 0.16, -s * 0.06, s * 0.08, s * 0.04, 0.7, -1);
  },
  banana(ctx, s) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#8a6d00';
    ctx.lineWidth = s * 0.2;
    ctx.beginPath(); ctx.arc(-s * 0.05, -s * 0.18, s * 0.42, 0.35, 2.25); ctx.stroke();
    ctx.strokeStyle = '#ffd92e';
    ctx.lineWidth = s * 0.16;
    ctx.beginPath(); ctx.arc(-s * 0.05, -s * 0.18, s * 0.42, 0.38, 2.22); ctx.stroke();
    ctx.strokeStyle = '#fff3a6';
    ctx.lineWidth = s * 0.04;
    ctx.beginPath(); ctx.arc(-s * 0.05, -s * 0.18, s * 0.36, 0.6, 2.0); ctx.stroke();
    circle(ctx, s * 0.31, -s * 0.03, s * 0.035, '#4a3500');
  },
  grapes(ctx, s) {
    const pos = [[-0.15, -0.12], [0, -0.14], [0.15, -0.12], [-0.08, 0.02], [0.08, 0.02], [-0.16, 0.0], [0.16, 0.0], [0, 0.15], [-0.08, 0.16], [0.08, 0.16], [0, 0.29]];
    for (const [x, y] of pos) ball(ctx, x * s * 1.2, y * s * 1.2 + s * 0.05, s * 0.1, '#8e44ad');
    leaf(ctx, 0, -s * 0.2, s * 0.24, -2.4, '#3fae3f');
  },
  watermelon(ctx, s) {
    ctx.save(); ctx.translate(0, -s * 0.1);
    ctx.beginPath(); ctx.arc(0, 0, s * 0.42, 0, Math.PI); ctx.closePath(); ctx.fillStyle = '#1e7d32'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s * 0.37, 0, Math.PI); ctx.closePath(); ctx.fillStyle = '#e8ffd6'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s * 0.33, 0, Math.PI); ctx.closePath();
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.33);
    g.addColorStop(0, '#ff6b81'); g.addColorStop(1, '#e8173a'); ctx.fillStyle = g; ctx.fill();
    for (const [x, y] of [[-0.15, 0.08], [0, 0.15], [0.15, 0.08], [-0.07, 0.22], [0.08, 0.22]]) {
      ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.ellipse(x * s, y * s, s * 0.018, s * 0.03, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  },
  orange(ctx, s) {
    ball(ctx, 0, s * 0.04, s * 0.36, '#ff8c1a');
    const rng = makeRng(11);
    for (let i = 0; i < 30; i++) circle(ctx, (rng() - 0.5) * s * 0.5, (rng() - 0.5) * s * 0.5 + s * 0.04, s * 0.008, 'rgba(160,70,0,0.4)');
    leaf(ctx, 0, -s * 0.3, s * 0.2, -0.6);
    specular(ctx, -s * 0.13, -s * 0.1, s * 0.1, s * 0.05, 0.6);
  },
  pineapple(ctx, s) {
    for (let i = -2; i <= 2; i++) leaf(ctx, 0, -s * 0.12, s * 0.28, -Math.PI / 2 + i * 0.35, '#2e9e4a');
    ctx.beginPath(); ctx.ellipse(0, s * 0.14, s * 0.24, s * 0.28, 0, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(-s * 0.08, s * 0.05, s * 0.02, 0, s * 0.14, s * 0.3);
    g.addColorStop(0, '#ffe066'); g.addColorStop(1, '#c78a00');
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(120,70,0,0.6)'; ctx.lineWidth = s * 0.012;
    for (let i = -6; i <= 6; i++) {
      ctx.beginPath(); ctx.moveTo(i * s * 0.07 - s * 0.3, -s * 0.2); ctx.lineTo(i * s * 0.07 + s * 0.3, s * 0.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i * s * 0.07 + s * 0.3, -s * 0.2); ctx.lineTo(i * s * 0.07 - s * 0.3, s * 0.5); ctx.stroke();
    }
    ctx.restore();
  },
  lemon(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, 0);
    ctx.bezierCurveTo(-s * 0.3, -s * 0.36, s * 0.3, -s * 0.36, s * 0.4, 0);
    ctx.bezierCurveTo(s * 0.3, s * 0.36, -s * 0.3, s * 0.36, -s * 0.4, 0);
    const g = ctx.createRadialGradient(-s * 0.1, -s * 0.1, s * 0.03, 0, 0, s * 0.4);
    g.addColorStop(0, '#fffbb0'); g.addColorStop(0.6, '#ffe11a'); g.addColorStop(1, '#b39b00');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#7a6a00'; ctx.lineWidth = s * 0.015; ctx.stroke();
    specular(ctx, -s * 0.12, -s * 0.1, s * 0.1, s * 0.04, 0.7);
  },
  lollipop(ctx, s) {
    ctx.fillStyle = '#f4f0e8'; ctx.fillRect(-s * 0.025, 0, s * 0.05, s * 0.44);
    ball(ctx, 0, -s * 0.1, s * 0.3, '#ff4fa3');
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.04;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 6; a += 0.1) {
      const r = (a / (Math.PI * 6)) * s * 0.27;
      ctx.lineTo(Math.cos(a) * r, -s * 0.1 + Math.sin(a) * r);
    }
    ctx.stroke();
  },
  candycane(ctx, s) {
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.05, s * 0.42);
      ctx.lineTo(-s * 0.05, -s * 0.12);
      ctx.arc(s * 0.1, -s * 0.12, s * 0.15, Math.PI, 0);
      ctx.lineTo(s * 0.25, -s * 0.02);
    };
    ctx.lineCap = 'round';
    path(); ctx.strokeStyle = '#7a0010'; ctx.lineWidth = s * 0.16; ctx.stroke();
    path(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.13; ctx.stroke();
    ctx.setLineDash([s * 0.06, s * 0.06]);
    path(); ctx.strokeStyle = '#e8162c'; ctx.lineWidth = s * 0.13; ctx.stroke();
    ctx.setLineDash([]);
  },
  gummy(ctx, s) {
    const col = 'rgba(40,220,90,0.85)';
    ctx.fillStyle = col;
    ctx.strokeStyle = '#0d6b2c';
    ctx.lineWidth = s * 0.015;
    const parts = [[0, -0.18, 0.15], [-0.13, -0.3, 0.06], [0.13, -0.3, 0.06], [0, 0.1, 0.2], [-0.2, 0.0, 0.07], [0.2, 0.0, 0.07], [-0.12, 0.3, 0.08], [0.12, 0.3, 0.08]];
    for (const [x, y, r] of parts) { circle(ctx, x * s, y * s, r * s, col, '#0d6b2c', s * 0.015); }
    circle(ctx, -s * 0.05, -s * 0.2, s * 0.02, '#0a3d19');
    circle(ctx, s * 0.05, -s * 0.2, s * 0.02, '#0a3d19');
    specular(ctx, -s * 0.06, s * 0.03, s * 0.08, s * 0.04, 0.8);
  },
  chocolate(ctx, s) {
    ctx.fillStyle = '#d32f2f';
    roundRect(ctx, -s * 0.3, s * 0.08, s * 0.6, s * 0.32, s * 0.03); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(s * 0.09)}px sans-serif`; ctx.textAlign = 'center';
    ctx.fillText('CHOCO', 0, s * 0.28);
    ctx.fillStyle = '#5d3a1a';
    roundRect(ctx, -s * 0.28, -s * 0.38, s * 0.56, s * 0.48, s * 0.04); ctx.fill();
    for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) {
      const x = -s * 0.25 + i * s * 0.26, y = -s * 0.35 + j * s * 0.14;
      ctx.fillStyle = '#7b4f2c'; roundRect(ctx, x, y, s * 0.22, s * 0.11, s * 0.02); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + s * 0.02, y + s * 0.015, s * 0.18, s * 0.02);
    }
  },
  swirl(ctx, s) {
    const cols = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#0a84ff', '#af52de'];
    for (let i = 0; i < 6; i++) {
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.arc(0, 0, s * 0.38, (i / 6) * Math.PI * 2, ((i + 1) / 6) * Math.PI * 2);
      ctx.closePath(); ctx.fillStyle = cols[i]; ctx.fill();
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = s * 0.03;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 5; a += 0.1) { const r = (a / (Math.PI * 5)) * s * 0.36; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.stroke();
    circle(ctx, 0, 0, s * 0.38, null, 'rgba(0,0,0,0.4)', s * 0.015);
    specular(ctx, -s * 0.12, -s * 0.14, s * 0.12, s * 0.06, 0.6);
  },
  jellybean(ctx, s) {
    const beans = [[-0.15, -0.1, 0.4, '#ff3366'], [0.15, -0.05, -0.5, '#ffcc00'], [0, 0.18, 0.1, '#33ccff']];
    for (const [x, y, r, c] of beans) {
      ctx.save(); ctx.translate(x * s, y * s); ctx.rotate(r);
      ctx.beginPath(); ctx.ellipse(0, 0, s * 0.17, s * 0.1, 0, 0, Math.PI * 2);
      const g = ctx.createLinearGradient(0, -s * 0.1, 0, s * 0.1);
      g.addColorStop(0, shade(c, 0.4)); g.addColorStop(1, shade(c, -0.3));
      ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = shade(c, -0.6); ctx.lineWidth = s * 0.012; ctx.stroke();
      specular(ctx, -s * 0.04, -s * 0.04, s * 0.06, s * 0.02, 0.8, 0);
      ctx.restore();
    }
  },
  cotton(ctx, s) {
    ctx.fillStyle = '#f4f0e8'; ctx.fillRect(-s * 0.025, s * 0.05, s * 0.05, s * 0.38);
    const puffs = [[0, -0.15, 0.2], [-0.17, -0.05, 0.15], [0.17, -0.05, 0.15], [-0.08, 0.06, 0.14], [0.08, 0.06, 0.14], [0, -0.3, 0.12]];
    for (const [x, y, r] of puffs) {
      const g = ctx.createRadialGradient(x * s - r * s * 0.3, y * s - r * s * 0.3, 0, x * s, y * s, r * s);
      g.addColorStop(0, '#ffe6f2'); g.addColorStop(1, '#ff8cc6');
      circle(ctx, x * s, y * s, r * s, g);
    }
  },
  cookie(ctx, s) {
    cookieBase(ctx, s, '#d9a05b');
    const rng = makeRng(5);
    for (let i = 0; i < 9; i++) {
      const a = rng() * Math.PI * 2, r = rng() * s * 0.26;
      circle(ctx, Math.cos(a) * r, Math.sin(a) * r, s * (0.03 + rng() * 0.02), '#4a2a12');
    }
  },
  golden(ctx, s) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.5);
    g.addColorStop(0, 'rgba(255,230,120,0.7)'); g.addColorStop(1, 'rgba(255,230,120,0)');
    circle(ctx, 0, 0, s * 0.5, g);
    cookieBase(ctx, s, '#ffcc33');
    const rng = makeRng(8);
    for (let i = 0; i < 7; i++) {
      const a = rng() * Math.PI * 2, r = rng() * s * 0.24;
      circle(ctx, Math.cos(a) * r, Math.sin(a) * r, s * 0.035, '#b8860b');
    }
    sparkle(ctx, -s * 0.2, -s * 0.22, s * 0.09);
    sparkle(ctx, s * 0.25, s * 0.15, s * 0.06);
  },
  fortune(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, s * 0.1);
    ctx.quadraticCurveTo(-s * 0.3, -s * 0.38, 0, -s * 0.3);
    ctx.quadraticCurveTo(s * 0.3, -s * 0.38, s * 0.4, s * 0.1);
    ctx.quadraticCurveTo(s * 0.1, -s * 0.05, 0, s * 0.25);
    ctx.quadraticCurveTo(-s * 0.1, -s * 0.05, -s * 0.4, s * 0.1);
    const g = ctx.createLinearGradient(0, -s * 0.35, 0, s * 0.25);
    g.addColorStop(0, '#f7d08a'); g.addColorStop(1, '#c98a2e');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#7a4f12'; ctx.lineWidth = s * 0.015; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(-s * 0.02, s * 0.05, s * 0.3, s * 0.06);
    ctx.fillStyle = '#c00'; ctx.fillRect(s * 0.05, s * 0.07, s * 0.15, s * 0.015);
  },
  macaron(ctx, s) {
    const shell = (y, c) => {
      ctx.beginPath(); ctx.ellipse(0, y, s * 0.36, s * 0.14, 0, 0, Math.PI * 2);
      const g = ctx.createLinearGradient(0, y - s * 0.14, 0, y + s * 0.14);
      g.addColorStop(0, shade(c, 0.4)); g.addColorStop(1, shade(c, -0.25));
      ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = shade(c, -0.5); ctx.lineWidth = s * 0.012; ctx.stroke();
    };
    shell(s * 0.12, '#7fd6c2');
    ctx.fillStyle = '#fff6e0'; roundRect(ctx, -s * 0.33, -s * 0.04, s * 0.66, s * 0.1, s * 0.05); ctx.fill();
    shell(-s * 0.1, '#7fd6c2');
    specular(ctx, -s * 0.1, -s * 0.15, s * 0.12, s * 0.03, 0.7, 0);
  },
  gingerbread(ctx, s) {
    const c = '#b5651d';
    ctx.fillStyle = c; ctx.strokeStyle = shade(c, -0.5); ctx.lineWidth = s * 0.015;
    ctx.lineCap = 'round';
    ctx.lineWidth = s * 0.16; ctx.strokeStyle = c;
    ctx.beginPath(); ctx.moveTo(-s * 0.27, -s * 0.02); ctx.lineTo(s * 0.27, -s * 0.02); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.12, s * 0.36); ctx.lineTo(0, s * 0.05); ctx.lineTo(s * 0.12, s * 0.36); ctx.stroke();
    circle(ctx, 0, -s * 0.26, s * 0.14, c);
    ctx.beginPath(); ctx.ellipse(0, s * 0.06, s * 0.15, s * 0.18, 0, 0, Math.PI * 2); ctx.fill();
    circle(ctx, -s * 0.05, -s * 0.28, s * 0.022, '#fff');
    circle(ctx, s * 0.05, -s * 0.28, s * 0.022, '#fff');
    ctx.strokeStyle = '#fff'; ctx.lineWidth = s * 0.02;
    ctx.beginPath(); ctx.arc(0, -s * 0.25, s * 0.06, 0.3, Math.PI - 0.3); ctx.stroke();
    for (const y of [0, 0.08, 0.16]) circle(ctx, 0, y * s, s * 0.025, '#e53935');
  },
  donut(ctx, s) {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.38, 0, Math.PI * 2); ctx.arc(0, 0, s * 0.12, 0, Math.PI * 2, true);
    ctx.fillStyle = '#d99a4e'; ctx.fill('evenodd');
    ctx.beginPath();
    const rng = makeRng(4);
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const r = s * (0.32 + (i % 2 ? 0.03 : -0.01) + rng() * 0.02);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.arc(0, 0, s * 0.15, 0, Math.PI * 2, true);
    ctx.fillStyle = '#ff7eb6'; ctx.fill('evenodd');
    const cols = ['#fff', '#ffeb3b', '#4fc3f7', '#81c784', '#e040fb'];
    for (let i = 0; i < 18; i++) {
      const a = rng() * Math.PI * 2, r = s * (0.19 + rng() * 0.12);
      ctx.save(); ctx.translate(Math.cos(a) * r, Math.sin(a) * r); ctx.rotate(rng() * 3);
      ctx.fillStyle = cols[i % cols.length]; ctx.fillRect(-s * 0.025, -s * 0.007, s * 0.05, s * 0.014);
      ctx.restore();
    }
    specular(ctx, -s * 0.15, -s * 0.18, s * 0.1, s * 0.04, 0.6);
  },
  starcookie(ctx, s) {
    star(ctx, 0, s * 0.02, s * 0.42, s * 0.2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.42);
    g.addColorStop(0, '#ffe7a8'); g.addColorStop(1, '#d99a3d');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#7a4f12'; ctx.lineWidth = s * 0.015; ctx.stroke();
    star(ctx, 0, s * 0.02, s * 0.3, s * 0.14);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.02; ctx.setLineDash([s * 0.03, s * 0.02]); ctx.stroke(); ctx.setLineDash([]);
    circle(ctx, 0, s * 0.02, s * 0.06, '#e53935');
  },
  cracker(ctx, s) {
    roundRect(ctx, -s * 0.34, -s * 0.34, s * 0.68, s * 0.68, s * 0.05);
    const g = ctx.createLinearGradient(-s * 0.3, -s * 0.3, s * 0.3, s * 0.3);
    g.addColorStop(0, '#f2cf85'); g.addColorStop(1, '#c48a3a');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#7a4f12'; ctx.lineWidth = s * 0.015; ctx.stroke();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) circle(ctx, i * s * 0.18, j * s * 0.18, s * 0.025, '#8a5a1a');
    // pickaxe icon
    ctx.strokeStyle = '#555'; ctx.lineWidth = s * 0.04; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-s * 0.18, s * 0.2); ctx.lineTo(s * 0.12, -s * 0.1); ctx.stroke();
    ctx.strokeStyle = '#ccc'; ctx.lineWidth = s * 0.05;
    ctx.beginPath(); ctx.arc(s * 0.1, -s * 0.08, s * 0.16, -2.6, -0.4); ctx.stroke();
  },
};

/** Builds and caches every sprite for a given cell size and palette. */
export class SpriteBank {
  constructor() {
    this.key = '';
  }

  build(cell, palette, { symbols = false, retro = false } = {}) {
    const k = `${cell}|${palette.join(',')}|${symbols}|${retro}`;
    if (k === this.key) return;
    this.key = k;
    const s = Math.round(cell);
    this.size = s;
    const make = (paint) => {
      const c = canvas(s);
      const ctx = c.getContext('2d');
      ctx.translate(s / 2, s / 2);
      paint(ctx, s);
      return retro ? pixelate(c, 14) : c;
    };
    this.kinds = KINDS.map((kd, i) => make((ctx, S) => {
      PAINTERS[kd.shape](ctx, S, palette[i]);
      if (symbols) {
        ctx.font = `bold ${Math.round(S * 0.3)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = S * 0.05;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(kd.symbol, 0, S * 0.03);
        ctx.fillStyle = '#fff';
        ctx.fillText(kd.symbol, 0, S * 0.03);
      }
    }));
    this.prism = make(paintPrism);
    this.bonus = {};
    for (const b of BONUSES) {
      this.bonus[b.id] = make((ctx, S) => {
        const g = ctx.createRadialGradient(0, 0, S * 0.1, 0, 0, S * 0.5);
        g.addColorStop(0, 'rgba(255,255,220,0.55)');
        g.addColorStop(1, 'rgba(255,255,220,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-S / 2, -S / 2, S, S);
        ctx.save();
        ctx.scale(0.9, 0.9);
        dropShadow(ctx, S);
        BONUS_PAINTERS[b.id](ctx, S);
        ctx.restore();
      });
    }
    this.rocks = [1, 2, 3].map((hp) => make((ctx, S) => paintRock(ctx, S, hp)));
    this.cage = make(paintCage);
    this.ice = [1, 2].map((n) => make((ctx, S) => paintIce(ctx, S, n)));
    this.glows = palette.map((c) => radialGlow(s * 1.6, c));
    this.whiteGlow = radialGlow(s * 1.6, '#ffffff');
  }
}

function pixelate(src, n) {
  const small = canvas(n * 2);
  const sctx = small.getContext('2d');
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(src, 0, 0, small.width, small.height);
  const out = canvas(src.width);
  const o = out.getContext('2d');
  o.imageSmoothingEnabled = false;
  o.drawImage(small, 0, 0, out.width, out.height);
  return out;
}

export function radialGlow(size, color) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, rgba(color.startsWith('#') ? color : '#ffffff', 0.9));
  g.addColorStop(0.35, rgba(color.startsWith('#') ? color : '#ffffff', 0.35));
  g.addColorStop(1, rgba(color.startsWith('#') ? color : '#ffffff', 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function paintPrism(ctx, s) {
  dropShadow(ctx, s);
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.4, 0, Math.PI * 2);
  ctx.fillStyle = '#222';
  ctx.fill();
  noShadow(ctx);
  ctx.save();
  ctx.clip();
  const cols = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#5ac8fa', '#0a84ff', '#af52de', '#ff2d92'];
  const n = 8;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < n; j++) {
      const y0 = -s * 0.4 + (i * s * 0.8) / 6;
      const x0 = -s * 0.4 + (j * s * 0.8) / n + (i % 2) * s * 0.05;
      ctx.fillStyle = cols[(i + j) % cols.length];
      ctx.fillRect(x0 + 1, y0 + 1, (s * 0.8) / n - 2, (s * 0.8) / 6 - 2);
    }
  }
  const g = ctx.createRadialGradient(-s * 0.12, -s * 0.15, s * 0.02, 0, 0, s * 0.42);
  g.addColorStop(0, 'rgba(255,255,255,0.65)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.05)');
  g.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = g;
  ctx.fillRect(-s / 2, -s / 2, s, s);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.4, 0, Math.PI * 2);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = s * 0.02;
  ctx.stroke();
  sparkle(ctx, -s * 0.16, -s * 0.18, s * 0.1);
  sparkle(ctx, s * 0.18, s * 0.12, s * 0.06);
}

function paintRock(ctx, s, hp) {
  const base = hp === 3 ? '#5b5f6b' : hp === 2 ? '#7d818c' : '#9a9ea8';
  const r = s * 0.46;
  dropShadow(ctx, s);
  roundRect(ctx, -r, -r, r * 2, r * 2, s * 0.12);
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, shade(base, 0.35));
  g.addColorStop(1, shade(base, -0.45));
  ctx.fillStyle = g;
  ctx.fill();
  noShadow(ctx);
  ctx.save();
  ctx.clip();
  const rng = makeRng(hp * 13);
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.12)';
    ctx.fillRect((rng() - 0.5) * s, (rng() - 0.5) * s, s * 0.02 + rng() * s * 0.03, s * 0.02 + rng() * s * 0.02);
  }
  // bevel
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = s * 0.05;
  roundRect(ctx, -r + s * 0.03, -r + s * 0.03, r * 2 - s * 0.06, r * 2 - s * 0.06, s * 0.1);
  ctx.stroke();
  // cracks show remaining durability
  ctx.strokeStyle = 'rgba(20,20,25,0.7)';
  ctx.lineWidth = s * 0.02;
  if (hp <= 2) {
    ctx.beginPath(); ctx.moveTo(-r * 0.6, -r); ctx.lineTo(-r * 0.2, -r * 0.3); ctx.lineTo(-r * 0.4, r * 0.2); ctx.lineTo(0, r * 0.7); ctx.stroke();
  }
  if (hp <= 1) {
    ctx.beginPath(); ctx.moveTo(r, -r * 0.3); ctx.lineTo(r * 0.3, 0); ctx.lineTo(r * 0.5, r * 0.6); ctx.moveTo(r * 0.3, 0); ctx.lineTo(-r * 0.2, -r * 0.3); ctx.stroke();
  }
  ctx.restore();
  if (hp === 3) {
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    for (let i = 0; i < 3; i++) star(ctx, -r * 0.4 + i * r * 0.4, r * 0.55, s * 0.04, s * 0.015, 4), ctx.fill();
  }
  roundRect(ctx, -r, -r, r * 2, r * 2, s * 0.12);
  ctx.strokeStyle = shade(base, -0.65);
  ctx.lineWidth = s * 0.02;
  ctx.stroke();
}

function paintCage(ctx, s) {
  const r = s * 0.47;
  ctx.lineCap = 'round';
  const bar = (x1, y1, x2, y2) => {
    ctx.strokeStyle = '#2b2f36';
    ctx.lineWidth = s * 0.065;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const g = ctx.createLinearGradient(x1 - s * 0.03, y1 - s * 0.03, x1 + s * 0.03, y1 + s * 0.03);
    g.addColorStop(0, '#f1f5fa'); g.addColorStop(0.5, '#9aa4b2'); g.addColorStop(1, '#59626f');
    ctx.strokeStyle = g;
    ctx.lineWidth = s * 0.04;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  };
  for (const t of [-0.5, 0, 0.5]) bar(t * r * 1.3, -r, t * r * 1.3, r);
  for (const t of [-0.6, 0.6]) bar(-r, t * r, r, t * r);
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    circle(ctx, x * r * 0.86, y * r * 0.86, s * 0.045, '#c9d1db', '#2b2f36', s * 0.012);
  }
  // padlock
  ctx.fillStyle = '#d4a017';
  roundRect(ctx, -s * 0.1, s * 0.12, s * 0.2, s * 0.16, s * 0.03);
  ctx.fill();
  ctx.strokeStyle = '#6b4f00'; ctx.lineWidth = s * 0.012; ctx.stroke();
  ctx.strokeStyle = '#c9d1db'; ctx.lineWidth = s * 0.03;
  ctx.beginPath(); ctx.arc(0, s * 0.12, s * 0.06, Math.PI, 0); ctx.stroke();
}

function paintIce(ctx, s, layers) {
  const r = s * 0.49;
  roundRect(ctx, -r, -r, r * 2, r * 2, s * 0.1);
  const g = ctx.createLinearGradient(-r, -r, r, r);
  const a = layers === 2 ? 0.62 : 0.38;
  g.addColorStop(0, `rgba(230,250,255,${a + 0.1})`);
  g.addColorStop(0.5, `rgba(150,215,255,${a})`);
  g.addColorStop(1, `rgba(90,170,240,${a + 0.1})`);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = s * 0.025;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = s * 0.03;
  ctx.beginPath(); ctx.moveTo(-r * 0.7, -r * 0.2); ctx.lineTo(-r * 0.2, -r * 0.7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-r * 0.6, r * 0.2); ctx.lineTo(r * 0.2, -r * 0.6); ctx.stroke();
  if (layers === 2) {
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = s * 0.012;
    ctx.beginPath(); ctx.moveTo(r * 0.2, r); ctx.lineTo(r * 0.35, r * 0.4); ctx.lineTo(r * 0.8, r * 0.2); ctx.moveTo(r * 0.35, r * 0.4); ctx.lineTo(r * 0.1, r * 0.1); ctx.stroke();
    roundRect(ctx, -r * 0.86, -r * 0.86, r * 1.72, r * 1.72, s * 0.08);
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.stroke();
  }
}

/** Paints a bonus sprite into a standalone canvas (for the help screen). */
export function bonusIcon(id, size) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  BONUS_PAINTERS[id](ctx, size);
  return c;
}

/** Paints a kind sprite into a standalone canvas (for the help screen). */
export function kindIcon(kindIndex, size, color) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  PAINTERS[KINDS[kindIndex].shape](ctx, size, color || KINDS[kindIndex].color);
  return c;
}

export function prismIcon(size) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  paintPrism(ctx, size);
  return c;
}
