import {
  boxesTouch, emptyBox, eraserHits, fitWidth, growBox, keepInSight, pinch, toWorld, zoomAt,
  type Box, type Point, type Size, type Stroke, type View,
} from './geometry.ts';
import { HeldSheet } from './held-sheet.ts';

export const PAGE: Size = { w: 794, h: 1123 }; // A4 at 96 dpi
const INK = '#1b2a4a';
const DESK = '#dfe3e8';
const PEN_WIDTH = 2.6;
const ERASER_RADIUS = 11; // screen pixels
const LINE_GAP = 32;
const LINE_START = 112;
/** Fingers are ignored for this long after the pen was last near the screen. */
const PALM_GUARD_MS = 400;
/** A touch this soon before the pen lands was probably the palm. */
const PALM_UNDO_MS = 500;
/** Without news of the held side button for this long, stop showing the eraser as active. */
const HELD_QUIET_MS = 3000;
/** If drawing the whole page takes longer than this, scale the old picture while moving. */
const FAST_PAINT_MS = 8;

export type Tool = 'pen' | 'eraser';

export interface Options {
  lowLatency: boolean;
  prediction: boolean;
  fingerDraws: boolean;
}

/** Measurements of the last pen stroke, for comparing settings and devices. */
export interface Readings {
  device: string;
  points: number;
  perSecond: number;
  longestGapMs: number;
  medianLagMs: number;
  mostPerEvent: number;
  predicted: boolean;
  pressure: [number, number];
}

interface Live {
  id: number;
  mode: Tool;
  stroke: Stroke;
  last: Point;
  predicted: { point: Point; time: number }[];
  times: number[];
  lags: number[];
  mostPerEvent: number;
  sawPrediction: boolean;
  /** Raw events are arriving, so move events only repeat the same points. */
  rawSeen: boolean;
  device: string;
}

const widthOf = (p: number) => PEN_WIDTH * (0.3 + 1.4 * p);

/** Draw the part of the line that became final when point i arrived. */
function drawSegment(ctx: CanvasRenderingContext2D, pts: Point[], i: number): void {
  const b = pts[i]!;
  const a = pts[i - 1];
  if (!a) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, widthOf(b.p) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const before = pts[i - 2];
  ctx.lineWidth = widthOf((a.p + b.p) / 2);
  ctx.beginPath();
  if (before) {
    ctx.moveTo((before.x + a.x) / 2, (before.y + a.y) / 2);
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  } else {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  ctx.stroke();
}

/** Draw from the last final position to the pen tip, plus any predicted points. */
function drawTail(ctx: CanvasRenderingContext2D, pts: Point[], extra: Point[] = []): void {
  const b = pts[pts.length - 1];
  if (!b) return;
  const a = pts[pts.length - 2] ?? b;
  ctx.lineWidth = widthOf((a.p + b.p) / 2);
  ctx.beginPath();
  ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
  ctx.lineTo(b.x, b.y);
  for (const e of extra) ctx.lineTo(e.x, e.y);
  ctx.stroke();
}

export class InkPage {
  tool: Tool = 'pen';
  /** Low latency is off because lag built up with it on the Android test tablet. */
  readonly options: Options = { lowLatency: false, prediction: false, fingerDraws: false };
  onView: (scale: number) => void = () => {};
  onReadings: (r: Readings) => void = () => {};
  /** Highest button code seen from the pen, to learn whether its side button is reported. */
  onPenButtons: (buttons: number) => void = () => {};
  /** The pen's side button or eraser end came into use, or stopped being used. */
  onHeld: (held: boolean) => void = () => {};
  /** A pen position was read while the button was held and the pen was down. */
  onHeldPoint: () => void = () => {};

  private readonly stage: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private screen!: CanvasRenderingContext2D;
  /** Everything final: desk, paper and finished ink, exactly as on screen. */
  private readonly dry = document.createElement('canvas');
  private readonly dryCtx = this.dry.getContext('2d', { alpha: false })!;
  private dryView: View = { scale: 1, x: 0, y: 0 };

  private strokes: Stroke[] = [];
  private view: View = { scale: 1, x: 0, y: 0 };
  private size: Size = { w: 1, h: 1 };
  private dpr = 1;
  private paintMs = 0;
  private frame = 0;
  private settle = 0;
  private live: Live | null = null;
  /** The screen area holding temporary ink that must be wiped on the next update. */
  private temporary: Box | null = null;

  private fingers = new Map<number, { x: number; y: number }>();
  private gestureStart: { time: number; view: View } | null = null;
  private penSeen = -Infinity;
  private readonly sheet = new HeldSheet();
  private heldShown = false;
  private heldLast: Point | null = null;
  private heldQuiet = 0;
  /** The button was held in the air just before the pen landed. */
  private landedHeld = false;
  /** What the page received from the pen lately, for Copy readings. */
  readonly penLog: string[] = [];
  private panning: { id: number; x: number; y: number } | null = null;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    stage.append(this.sheet.element);
    this.makeCanvas();
    this.resize();
    this.fit();
    document.addEventListener('selectionchange', () => this.heldStroke());
    new ResizeObserver(() => this.resize()).observe(stage);

    stage.addEventListener('pointerdown', (e) => this.down(e));
    stage.addEventListener('pointermove', (e) => this.move(e));
    // Arrives as soon as the browser hears from the pen, without waiting for the next frame.
    stage.addEventListener('pointerrawupdate', (e) => this.raw(e as PointerEvent));
    stage.addEventListener('pointerup', (e) => this.up(e));
    stage.addEventListener('pointercancel', (e) => this.up(e));
    stage.addEventListener('contextmenu', (e) => e.preventDefault());
    stage.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  get lowLatencyActive(): boolean {
    return this.screen.getContextAttributes().desynchronized === true;
  }

  get strokeCount(): number {
    return this.strokes.length;
  }

  setLowLatency(on: boolean): void {
    this.options.lowLatency = on;
    this.makeCanvas();
    this.resize(true);
  }

  clear(): void {
    this.strokes = [];
    this.paintAll();
  }

  fit(): void {
    this.setView(fitWidth(PAGE, this.size, 88));
  }

  zoomBy(factor: number): void {
    this.setView(zoomAt(this.view, factor, this.size.w / 2, this.size.h / 2));
  }

  // ---------------------------------------------------------------- drawing

  private makeCanvas(): void {
    const next = document.createElement('canvas');
    // An opaque canvas gives the browser the best chance of using its fast path.
    this.screen = next.getContext('2d', {
      alpha: false,
      desynchronized: this.options.lowLatency,
    })!;
    if (this.canvas) this.canvas.replaceWith(next);
    else this.stage.prepend(next);
    this.canvas = next;
  }

  private resize(force = false): void {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (!force && w === this.size.w && h === this.size.h && dpr === this.dpr) return;
    this.size = { w, h };
    this.dpr = dpr;
    for (const c of [this.canvas, this.dry]) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
    }
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.sheet.resize(w, h);
    this.setView(this.view);
    this.paintAll();
  }

  private setView(v: View): void {
    this.view = keepInSight(v, PAGE, this.size);
    this.onView(this.view.scale);
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      if (this.paintMs < FAST_PAINT_MS) this.paintAll();
      else this.paintMoved();
    });
  }

  private useWorld(ctx: CanvasRenderingContext2D, v: View): void {
    const s = v.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, v.x * this.dpr, v.y * this.dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
  }

  private clipToPage(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.rect(0, 0, PAGE.w, PAGE.h);
    ctx.clip();
  }

  /** Page area to whole screen pixels, with a small margin, kept on the canvas. */
  private pixels(box: Box): { x: number; y: number; w: number; h: number } {
    const s = this.view.scale * this.dpr;
    const x0 = Math.max(0, Math.floor(box.x0 * s + this.view.x * this.dpr) - 2);
    const y0 = Math.max(0, Math.floor(box.y0 * s + this.view.y * this.dpr) - 2);
    const x1 = Math.min(this.dry.width, Math.ceil(box.x1 * s + this.view.x * this.dpr) + 2);
    const y1 = Math.min(this.dry.height, Math.ceil(box.y1 * s + this.view.y * this.dpr) + 2);
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  private wholeScreen(): Box {
    const a = toWorld(this.view, 0, 0);
    const b = toWorld(this.view, this.size.w, this.size.h);
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }

  /** Redraw final content inside one area. */
  private paintDry(area: Box): void {
    const ctx = this.dryCtx;
    const r = this.pixels(area);
    if (!r.w || !r.h) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.fillStyle = DESK;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    this.useWorld(ctx, this.view);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAGE.w, PAGE.h);
    this.clipToPage(ctx);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#d5deea';
    ctx.beginPath();
    for (let y = LINE_START; y < PAGE.h - 40; y += LINE_GAP) {
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE.w, y);
    }
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    const live = this.live?.mode === 'pen' ? [this.live.stroke] : [];
    for (const s of [...this.strokes, ...live]) {
      if (!boxesTouch(s.box, area)) continue;
      for (let i = 0; i < s.points.length; i++) drawSegment(ctx, s.points, i);
      if (s !== live[0]) drawTail(ctx, s.points);
    }
    ctx.restore();
  }

  private copyToScreen(area: Box): void {
    const r = this.pixels(area);
    if (!r.w || !r.h) return;
    this.screen.setTransform(1, 0, 0, 1, 0, 0);
    this.screen.drawImage(this.dry, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  }

  private paintAll(): void {
    clearTimeout(this.settle);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const start = performance.now();
    this.dryView = this.view;
    this.paintDry(this.wholeScreen());
    this.paintMs = performance.now() - start;
    this.temporary = null;
    this.copyToScreen(this.wholeScreen());
  }

  /** A quick stand-in while moving a heavy page. A sharp repaint follows. */
  private paintMoved(): void {
    const ctx = this.screen;
    const k = this.view.scale / this.dryView.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = DESK;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.useWorld(ctx, this.view);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAGE.w, PAGE.h);
    ctx.setTransform(
      k, 0, 0, k,
      (this.view.x - this.dryView.x * k) * this.dpr,
      (this.view.y - this.dryView.y * k) * this.dpr,
    );
    ctx.drawImage(this.dry, 0, 0);
    clearTimeout(this.settle);
    this.settle = window.setTimeout(() => this.paintAll(), 120);
  }

  /** Make sure the page is sharp and in place before the pen touches it. */
  private flush(): void {
    if (this.frame || this.dryView !== this.view) this.paintAll();
  }

  // ------------------------------------------------------------------ input

  private at(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private point(e: PointerEvent): Point {
    const s = this.at(e);
    const w = toWorld(this.view, s.x, s.y);
    return { x: w.x, y: w.y, p: e.pointerType === 'pen' ? e.pressure : 0.5 };
  }

  private down(e: PointerEvent): void {
    if (e.target !== this.canvas && !this.sheet.element.contains(e.target as Node)) return;
    // A touch may only be the palm, so it does not count.
    if (e.pointerType !== 'touch') {
      // Chrome sends nothing when the pen lands with its button held. Our Android app can.
      this.landedHeld = e.pointerType === 'pen' && this.sheet.on;
      this.hold(false);
    }
    e.preventDefault();
    this.stage.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') return this.fingerDown(e);

    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (!this.live) this.panning = { id: e.pointerId, ...this.at(e) };
      return;
    }
    if (e.pointerType === 'pen') {
      this.notePen(e);
      this.dropPalm();
    }
    if (!this.live) this.begin(e);
  }

  private notePen(e: PointerEvent): void {
    this.log(`${e.type} buttons ${e.buttons}${this.live ? ` ${this.live.mode}` : ''}`);
    this.penSeen = performance.now();
    if (e.buttons) this.onPenButtons(e.buttons);
  }

  private log(line: string): void {
    const last = this.penLog.at(-1);
    if (last?.replace(/ x\d+$/, '') === line) {
      this.penLog[this.penLog.length - 1] = `${line} x${Number(/ x(\d+)$/.exec(last)?.[1] ?? 1) + 1}`;
      return;
    }
    this.penLog.push(line);
    if (this.penLog.length > 40) this.penLog.shift();
  }

  /**
   * Chrome on Android never reports the side button once the pen touches the page. It does while
   * the pen hovers, but with the tip's code, 1. Windows sends 2, and our Android app turns the pen
   * into an eraser, 32. Those two are handled in begin().
   */
  private noteHover(e: PointerEvent): void {
    if (this.live) return;
    this.hold(e.buttons === 1);
    if (!this.sheet.on) return;
    // Hovering means the pen is up, so the last held stroke is over.
    this.heldLast = null;
    this.sheet.clear();
    this.showEraser(this.point(e));
  }

  private hold(held: boolean): void {
    if (!held && this.sheet.on) this.hideTemporary();
    if (!held) this.heldLast = null;
    if (held) this.flush();
    this.sheet.on = held;
    this.showHeld(held);
  }

  private showHeld(held: boolean): void {
    clearTimeout(this.heldQuiet);
    // The pen may leave without another event. The sheet stays, in case it is only resting.
    if (held) this.heldQuiet = window.setTimeout(() => this.live || this.showHeld(false), HELD_QUIET_MS);
    if (held === this.heldShown) return;
    this.heldShown = held;
    this.onHeld(held);
  }

  /** Erase along a stroke made with the side button held. */
  private heldStroke(): void {
    const seen = this.sheet.on ? this.sheet.read() : null;
    if (!seen) return;
    this.penSeen = performance.now();
    this.log('selection');
    this.hold(true);
    const to = { ...toWorld(this.view, seen.to.x, seen.to.y), p: 0 };
    const from = this.heldLast ?? { ...toWorld(this.view, seen.from.x, seen.from.y), p: 0 };
    this.erase(from, to);
    this.heldLast = to;
    this.showEraser(to);
    this.onHeldPoint();
  }

  /** The pen has landed: forget any touching palm and undo what it just moved. */
  private dropPalm(): void {
    if (this.live?.device === 'touch') this.cancelLive();
    if (this.gestureStart && performance.now() - this.gestureStart.time < PALM_UNDO_MS) {
      this.setView(this.gestureStart.view);
    }
    this.fingers.clear();
    this.gestureStart = null;
  }

  private fingerDown(e: PointerEvent): void {
    if (performance.now() - this.penSeen < PALM_GUARD_MS) return;
    if (this.live && this.live.device !== 'touch') return;
    this.hold(false);
    if (this.fingers.size >= 2) return;
    this.fingers.set(e.pointerId, this.at(e));
    this.gestureStart ??= { time: performance.now(), view: this.view };
    if (this.options.fingerDraws && this.fingers.size === 1) this.begin(e);
    else this.cancelLive(); // a second finger means move, not draw
  }

  private begin(e: PointerEvent): void {
    this.flush();
    // 2 is the pen's side button and 32 its eraser end.
    const eraserHeld = e.pointerType === 'pen' && (this.landedHeld || (e.buttons & (2 | 32)) !== 0);
    const mode: Tool = eraserHeld ? 'eraser' : this.tool;
    this.showHeld(eraserHeld);
    const p = this.point(e);
    this.live = {
      id: e.pointerId,
      mode,
      stroke: { points: [], box: emptyBox() },
      last: p,
      predicted: [],
      times: [],
      lags: [],
      mostPerEvent: 0,
      sawPrediction: false,
      rawSeen: false,
      device: e.pointerType,
    };
    this.add([e]);
    this.present();
  }

  private raw(e: PointerEvent): void {
    if (!this.options.lowLatency || this.live?.id !== e.pointerId) return;
    this.live.rawSeen = true;
    this.take(e);
    this.present();
  }

  private move(e: PointerEvent): void {
    if (e.pointerType === 'pen') {
      this.notePen(e);
      this.noteHover(e);
    }

    if (this.panning?.id === e.pointerId) {
      const p = this.at(e);
      const { x, y } = this.panning;
      this.panning = { id: e.pointerId, ...p };
      this.setView({ ...this.view, x: this.view.x + p.x - x, y: this.view.y + p.y - y });
      return;
    }
    const live = this.live;
    if (live?.id === e.pointerId) {
      if (!live.rawSeen) this.take(e);
      live.predicted = [];
      if (this.options.prediction && live.mode === 'pen') {
        for (const f of e.getPredictedEvents?.() ?? []) {
          live.predicted.push({ point: { ...this.point(f), p: live.last.p }, time: f.timeStamp });
        }
        live.sawPrediction ||= live.predicted.length > 0;
      }
      this.present();
      return;
    }
    if (this.fingers.has(e.pointerId)) this.fingerMove(e);
  }

  private fingerMove(e: PointerEvent): void {
    const from = this.fingers.get(e.pointerId)!;
    const to = this.at(e);
    const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
    this.fingers.set(e.pointerId, to);
    if (other) this.setView(pinch(this.view, from, other, to, other));
    else if (!this.options.fingerDraws) {
      this.setView({ ...this.view, x: this.view.x + to.x - from.x, y: this.view.y + to.y - from.y });
    }
  }

  private up(e: PointerEvent): void {
    if (this.panning?.id === e.pointerId) this.panning = null;
    this.fingers.delete(e.pointerId);
    if (!this.fingers.size) this.gestureStart = null;
    if (e.pointerType === 'pen') this.notePen(e);
    if (this.live?.id === e.pointerId) this.finish();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.live) return;
    const unit = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) {
      const p = this.at(e);
      this.setView(zoomAt(this.view, Math.exp(-e.deltaY * unit * 0.0025), p.x, p.y));
    } else {
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
      this.setView({ ...this.view, x: this.view.x - dx, y: this.view.y - dy });
    }
  }

  // ---------------------------------------------------------------- strokes

  /** Take every point the browser merged into this event. */
  private take(e: PointerEvent): void {
    const merged = e.getCoalescedEvents?.() ?? [];
    this.add(merged.length ? merged : [e]);
  }

  private add(events: PointerEvent[]): void {
    const live = this.live!;
    live.mostPerEvent = Math.max(live.mostPerEvent, events.length);

    const ctx = this.dryCtx;
    ctx.save();
    this.useWorld(ctx, this.view);
    this.clipToPage(ctx);
    for (const e of events) {
      live.times.push(e.timeStamp);
      const p = this.point(e);
      if (live.mode === 'eraser') {
        this.erase(live.last, p);
      } else {
        const pts = live.stroke.points;
        const prev = pts[pts.length - 1];
        if (prev && prev.x === p.x && prev.y === p.y) continue;
        pts.push(p);
        growBox(live.stroke.box, p.x, p.y, widthOf(1));
        drawSegment(ctx, pts, pts.length - 1);
        this.temporary ??= emptyBox();
        if (prev) growBox(this.temporary, prev.x, prev.y, widthOf(1));
        growBox(this.temporary, p.x, p.y, widthOf(1));
      }
      live.last = p;
    }
    ctx.restore();
    live.lags.push(performance.now() - events[events.length - 1]!.timeStamp);
  }

  private erase(from: Point, to: Point): void {
    const radius = ERASER_RADIUS / this.view.scale;
    const gone = this.strokes.filter((s) => eraserHits(s, from, to, radius));
    if (!gone.length) return;
    this.log(`erased ${gone.length}`);
    this.strokes = this.strokes.filter((s) => !gone.includes(s));
    const area = emptyBox();
    for (const s of gone) {
      growBox(area, s.box.x0, s.box.y0);
      growBox(area, s.box.x1, s.box.y1);
    }
    this.paintDry(area);
    this.copyToScreen(area);
  }

  /** Update only the part of the screen the pen has just changed. */
  private present(): void {
    const live = this.live;
    if (!live) return;
    if (live.mode === 'eraser') return this.showEraser(live.last);
    this.hideTemporary();

    const ctx = this.screen;
    ctx.save();
    this.useWorld(ctx, this.view);
    const pts = live.stroke.points;
    const now = live.times[live.times.length - 1] ?? 0;
    const ahead = live.predicted.filter((f) => f.time > now).map((f) => f.point);
    this.clipToPage(ctx);
    drawTail(ctx, pts, ahead);
    this.temporary = emptyBox();
    for (const p of [...pts.slice(-2), ...ahead]) {
      growBox(this.temporary, p.x, p.y, widthOf(1));
    }
    ctx.restore();
  }

  private hideTemporary(): void {
    if (this.temporary) this.copyToScreen(this.temporary);
    this.temporary = null;
  }

  private showEraser(at: Point): void {
    this.hideTemporary();
    const ctx = this.screen;
    const r = ERASER_RADIUS / this.view.scale;
    ctx.save();
    this.useWorld(ctx, this.view);
    ctx.lineWidth = 1.5 / this.view.scale;
    ctx.strokeStyle = '#5b6675';
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    this.temporary = emptyBox();
    growBox(this.temporary, at.x, at.y, r + 2 / this.view.scale);
  }

  private finish(): void {
    const live = this.live!;
    if (live.mode !== this.tool) this.showHeld(false);
    live.predicted = [];
    if (live.mode === 'pen' && live.stroke.points.length) {
      const ctx = this.dryCtx;
      ctx.save();
      this.useWorld(ctx, this.view);
      this.clipToPage(ctx);
      drawTail(ctx, live.stroke.points);
      ctx.restore();
      this.strokes.push(live.stroke);
      this.report(live);
    }
    this.hideTemporary();
    this.live = null;
  }

  private cancelLive(): void {
    if (!this.live) return;
    this.live = null;
    this.paintAll();
  }

  private report(live: Live): void {
    const t = live.times;
    if (t.length < 2) return;
    let gap = 0;
    for (let i = 1; i < t.length; i++) gap = Math.max(gap, t[i]! - t[i - 1]!);
    const seconds = (t[t.length - 1]! - t[0]!) / 1000;
    const lags = [...live.lags].sort((a, b) => a - b);
    let low = 1;
    let high = 0;
    for (const { p } of live.stroke.points) {
      low = Math.min(low, p);
      high = Math.max(high, p);
    }
    this.onReadings({
      device: live.device,
      points: t.length,
      perSecond: seconds > 0 ? Math.round((t.length - 1) / seconds) : 0,
      longestGapMs: Math.round(gap),
      medianLagMs: Math.round(lags[Math.floor(lags.length / 2)]! * 10) / 10,
      mostPerEvent: live.mostPerEvent,
      predicted: live.sawPrediction,
      pressure: [Math.round(low * 100) / 100, Math.round(high * 100) / 100],
    });
  }
}
