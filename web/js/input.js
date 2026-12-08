// Pointer (mouse / touch / pen) and keyboard input for the board.

import { actionForKey } from './settings.js';

export class Input {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} handlers { cellAt(px,py), onTap(cell), onDrag(from,to), onAction(action, ev) }
   */
  constructor(canvas, handlers, getKeys) {
    this.canvas = canvas;
    this.h = handlers;
    this.getKeys = getKeys;
    this.down = null;
    this.enabled = true;
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.pointerUp(e));
    canvas.addEventListener('pointercancel', () => { this.down = null; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.key(e));
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  pointerDown(e) {
    if (!this.enabled) return;
    e.preventDefault();
    this.canvas.setPointerCapture?.(e.pointerId);
    const [x, y] = this.pos(e);
    const cell = this.h.cellAt(x, y);
    this.down = { x, y, cell, dragged: false };
    if (this.h.onHover) this.h.onHover(cell);
  }

  pointerMove(e) {
    const [x, y] = this.pos(e);
    if (!this.down) {
      if (this.h.onHover && e.pointerType === 'mouse') this.h.onHover(this.h.cellAt(x, y));
      return;
    }
    if (!this.enabled || this.down.dragged || !this.down.cell) return;
    const dx = x - this.down.x, dy = y - this.down.y;
    const th = this.h.cellSize() * 0.35;
    if (Math.abs(dx) < th && Math.abs(dy) < th) return;
    const [cx, cy] = this.down.cell;
    const to = Math.abs(dx) > Math.abs(dy) ? [cx + Math.sign(dx), cy] : [cx, cy + Math.sign(dy)];
    this.down.dragged = true;
    this.h.onDrag(this.down.cell, to);
  }

  pointerUp() {
    if (!this.down) return;
    const d = this.down;
    this.down = null;
    if (!this.enabled || d.dragged) return;
    if (d.cell) this.h.onTap(d.cell);
  }

  key(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
    if (this.h.captureKey && this.h.captureKey(e)) return;
    const action = actionForKey(this.getKeys(), e.code);
    if (!action) return;
    if (this.h.onAction(action, e)) e.preventDefault();
  }
}
