// Touch / mouse play on the visualizer, expressed through Milkdrop's own per-frame vars
// (cx/cy = warp centre, dx/dy = drift, rot, zoom, wave_x/wave_y), so every preset reacts in its own way.
//   press        → burst at that spot (zoom kick + flash) and the waveform jumps there
//   drag         → the vortex centre follows, the image smears along the drag, sideways speed spins it
//   pinch        → zoom in/out, twist → rotate
//   double tap   → next preset (touch) · double click → fullscreen (mouse)

export interface TouchState {
  mix: number; // 0..1, how much the touch overrides the preset's centre
  x: number; // 0..1, left → right
  y: number; // 0..1, top → bottom (Milkdrop's cy)
  vx: number; // smoothed velocity, screen-widths per second
  vy: number;
  burst: number; // 0..1 decaying kick
  pinch: number; // zoom factor delta (−0.5..0.5)
  twist: number; // radians/frame-ish
}

export class TouchInput {
  readonly s: TouchState = { mix: 0, x: 0.5, y: 0.5, vx: 0, vy: 0, burst: 0, pinch: 0, twist: 0 };
  private pts = new Map<number, { x: number; y: number; t: number }>();
  private down = false;
  private lastTap = 0;
  private lastTapType = '';
  private pinchStart = 0;
  private angleStart = 0;
  onDoubleTap?: (pointerType: string) => void;
  onTap?: () => void;
  /** desktop app: a plain mouse drag moves the window (Shift-drag still steers the picture) */
  onDragWindow?: () => void;
  private dragFrom: { x: number; y: number } | null = null;

  constructor(private el: HTMLElement) {
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(t, (e) => this.onUp(e));
  }

  private norm(e: PointerEvent) {
    const r = this.el.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.el.setPointerCapture?.(e.pointerId);
    const p = this.norm(e);
    this.pts.set(e.pointerId, { ...p, t: performance.now() });
    this.down = true;
    this.dragFrom = this.onDragWindow && e.pointerType === 'mouse' && !e.shiftKey ? { x: e.clientX, y: e.clientY } : null;
    if (this.pts.size === 1) {
      this.s.x = p.x;
      this.s.y = p.y;
      this.s.burst = 1;
      this.onTap?.();
      const now = performance.now();
      if (now - this.lastTap < 320 && this.lastTapType === e.pointerType) this.onDoubleTap?.(e.pointerType);
      this.lastTap = now;
      this.lastTapType = e.pointerType;
    } else if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      this.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
      this.angleStart = Math.atan2(b.y - a.y, b.x - a.x);
    }
  }

  private onMove(e: PointerEvent) {
    const prev = this.pts.get(e.pointerId);
    if (!prev) return;
    if (this.dragFrom) {
      if (Math.hypot(e.clientX - this.dragFrom.x, e.clientY - this.dragFrom.y) < 4) return;
      // hand the gesture to the window manager; no pointerup will follow
      this.dragFrom = null;
      this.pts.clear();
      this.down = false;
      try { this.el.releasePointerCapture?.(e.pointerId); } catch {}
      this.onDragWindow?.();
      return;
    }
    const p = this.norm(e);
    const now = performance.now();
    const dt = Math.max(1, now - prev.t) / 1000;
    this.pts.set(e.pointerId, { ...p, t: now });
    if (this.pts.size === 1) {
      this.s.x = p.x;
      this.s.y = p.y;
      const k = 0.35;
      this.s.vx += k * ((p.x - prev.x) / dt - this.s.vx);
      this.s.vy += k * ((p.y - prev.y) / dt - this.s.vy);
    } else if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      this.s.x = (a.x + b.x) / 2;
      this.s.y = (a.y + b.y) / 2;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchStart > 0.01) this.s.pinch = Math.max(-0.5, Math.min(0.5, Math.log(d / this.pinchStart)));
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      let da = ang - this.angleStart;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      this.s.twist = Math.max(-0.08, Math.min(0.08, da * 0.1));
    }
  }

  private onUp(e: PointerEvent) {
    if (!this.pts.delete(e.pointerId)) return;
    if (this.pts.size < 2) {
      this.pinchStart = 0;
    }
    if (this.pts.size === 0) this.down = false;
  }

  /** advance envelopes; call once per rendered frame */
  update(dt: number) {
    const s = this.s;
    s.mix += ((this.down ? 1 : 0) - s.mix) * (1 - Math.exp(-dt / (this.down ? 0.08 : 0.6)));
    s.burst *= Math.exp(-dt / 0.25);
    if (!this.down) {
      s.vx *= Math.exp(-dt / 0.3);
      s.vy *= Math.exp(-dt / 0.3);
      s.pinch *= Math.exp(-dt / 0.5);
      s.twist *= Math.exp(-dt / 0.4);
    }
  }

  get active() {
    const s = this.s;
    return s.mix > 0.002 || s.burst > 0.002 || Math.abs(s.pinch) > 0.002 || Math.abs(s.twist) > 0.0005;
  }
}
