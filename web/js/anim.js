// Promise based tween / timer system driven by the render loop clock, so that
// pausing the game also pauses every running animation.

import { Ease } from './util.js';

export class Tweens {
  constructor() {
    this.list = [];
    this.timers = [];
    this.speed = 1;
    this.time = 0;
  }

  /** Animates numeric properties of obj to the values in `to`. Durations in ms. */
  to(obj, to, dur, { ease = Ease.outQuad, delay = 0, onUpdate = null } = {}) {
    return new Promise((resolve) => {
      const from = {};
      for (const k of Object.keys(to)) from[k] = obj[k] ?? 0;
      this.list.push({ obj, from, to, dur: Math.max(1, dur), t: -delay, ease, resolve, onUpdate, started: false });
    });
  }

  /** Moves obj along a polyline of [x,y] points (cell units) at constant speed. */
  path(obj, pts, msPerCell, { ease = Ease.linear, delay = 0, bounce = true } = {}) {
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      segs.push(d);
      total += d;
    }
    const dur = Math.max(60, total * msPerCell);
    const state = { p: 0 };
    return this.to(state, { p: 1 }, dur, {
      ease: bounce ? Ease.inQuad : ease,
      delay,
      onUpdate: () => {
        let dist = state.p * total;
        for (let i = 0; i < segs.length; i++) {
          if (dist <= segs[i] || i === segs.length - 1) {
            const f = segs[i] ? Math.min(1, dist / segs[i]) : 1;
            obj.rx = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f;
            obj.ry = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f;
            break;
          }
          dist -= segs[i];
        }
      },
    }).then(() => {
      if (!bounce) return;
      obj.squash = 0.18;
      return this.to(obj, { squash: 0 }, 220, { ease: Ease.outElastic });
    });
  }

  wait(ms) {
    return new Promise((resolve) => this.timers.push({ t: ms, resolve }));
  }

  update(dtMs) {
    const dt = dtMs * this.speed;
    this.time += dt;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const tw = this.list[i];
      tw.t += dt;
      if (tw.t < 0) continue;
      if (!tw.started) {
        tw.started = true;
        for (const k of Object.keys(tw.to)) tw.from[k] = tw.obj[k] ?? 0;
      }
      const f = Math.min(1, tw.t / tw.dur);
      const e = tw.ease(f);
      for (const k in tw.to) tw.obj[k] = tw.from[k] + (tw.to[k] - tw.from[k]) * e;
      if (tw.onUpdate) tw.onUpdate(e);
      if (f >= 1) {
        this.list.splice(i, 1);
        tw.resolve();
      }
    }
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const tm = this.timers[i];
      tm.t -= dt;
      if (tm.t <= 0) {
        this.timers.splice(i, 1);
        tm.resolve();
      }
    }
  }

  /**
   * Drops every running tween and timer WITHOUT resolving their promises:
   * async turn sequences waiting on them are abandoned (and garbage
   * collected) instead of continuing on a board that no longer exists.
   */
  clear() {
    this.list = [];
    this.timers = [];
  }
}
