// Animated background: star field, a glowing horizon sun and a perspective
// neon grid. Pauses when the tab is hidden or while a game is running.
export function startBackground(canvas, getAccent) {
  const c = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1, raf = 0, running = true, t0 = performance.now();
  const stars = Array.from({ length: 260 }, () => ({
    x: Math.random(), y: Math.random() * 0.62, z: Math.random(), tw: Math.random() * Math.PI * 2,
  }));
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function frame(now) {
    if (!running) return;
    const t = (now - t0) / 1000;
    const accent = getAccent() || '#ff4fd8';
    const hz = h * 0.64;
    // sky
    const sky = c.createLinearGradient(0, 0, 0, hz);
    sky.addColorStop(0, '#05030f');
    sky.addColorStop(0.6, '#120630');
    sky.addColorStop(1, '#2a0a45');
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    // stars
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t * (0.6 + s.z) + s.tw));
      c.fillStyle = `rgba(235,225,255,${a * (0.35 + s.z * 0.65)})`;
      const r = 0.4 + s.z * 1.2;
      c.fillRect(s.x * w, s.y * h, r, r);
    }
    // sun
    const sr = Math.min(w, h) * 0.2;
    const sx = w * 0.5, sy = hz - sr * 0.35;
    const glow = c.createRadialGradient(sx, sy, sr * 0.2, sx, sy, sr * 2.6);
    glow.addColorStop(0, hexA(accent, 0.35));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = glow;
    c.fillRect(0, 0, w, hz + 2);
    c.save();
    c.beginPath();
    c.arc(sx, sy, sr, 0, Math.PI * 2);
    c.clip();
    const sun = c.createLinearGradient(0, sy - sr, 0, sy + sr);
    sun.addColorStop(0, '#ffe66b');
    sun.addColorStop(0.55, '#ff6b9a');
    sun.addColorStop(1, accent);
    c.fillStyle = sun;
    c.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
    c.fillStyle = '#1a0533';
    for (let i = 0; i < 7; i++) {
      const y = sy + sr * (0.05 + i * 0.14) + ((t * 6) % (sr * 0.14));
      c.fillRect(sx - sr, y, sr * 2, 2 + i * 1.6);
    }
    c.restore();
    // ground
    const g = c.createLinearGradient(0, hz, 0, h);
    g.addColorStop(0, '#16042c');
    g.addColorStop(1, '#030108');
    c.fillStyle = g;
    c.fillRect(0, hz, w, h - hz);
    // grid
    c.strokeStyle = hexA(accent, 0.55);
    c.lineWidth = 1.2;
    c.shadowColor = accent;
    c.shadowBlur = 8;
    c.beginPath();
    const vx = w / 2;
    for (let i = -24; i <= 24; i++) {
      c.moveTo(vx + i * 6, hz);
      c.lineTo(vx + i * w * 0.12, h);
    }
    const speed = (t * 0.35) % 1;
    for (let i = 0; i < 18; i++) {
      const p = (i + speed) / 18;
      const y = hz + (h - hz) * p * p;
      c.moveTo(0, y);
      c.lineTo(w, y);
    }
    c.stroke();
    c.shadowBlur = 0;
    // horizon line
    c.fillStyle = hexA(accent, 0.9);
    c.fillRect(0, hz - 1, w, 2);
    raf = requestAnimationFrame(frame);
  }
  function hexA(hex, a) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return `rgba(255,79,216,${a})`;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }
  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);
  return {
    pause() { running = false; cancelAnimationFrame(raf); },
    resume() { if (!running) { running = true; raf = requestAnimationFrame(frame); } },
    still() { running = true; frame(performance.now()); running = false; },
  };
}
