import {
  boxesTouch, boxOf, cutStroke, emptyBox, eraserHits, fitWidth, growBox, joinBoxes, keepInSight, loopHolds, pinch,
  toWorld, zoomAt, type Box, type Margins, type Point, type Size, type View,
} from './geometry.ts';
import { drawInk, drawPaper, drawSegment, drawStroke, drawTail, useInk } from './draw.ts';
import { shade } from './shade.ts';
import { HeldSheet } from './held-sheet.ts';
import { figure, neaten, type Figure } from './shapes.ts';
import { addPoint, drawOrder, newStroke, redraw, roundPoint, strokeWidth, type InkStroke, type Pen } from './stroke.ts';
import type { Page } from '../pages/note-doc.ts';
import type { InkChange } from '../pages/page-doc.ts';
import { isCanvas } from '../pages/paper.ts';

/** Space between pages, in page units. */
const GAP = 24;
const MARGINS: Margins = { top: 92, bottom: 180 };
/** Fingers are ignored for this long after the pen was last near the screen. */
const PALM_GUARD_MS = 400;
/** A touch this soon before the pen lands was probably the palm. */
const PALM_UNDO_MS = 500;
/** Without news of the held side button for this long, stop showing the eraser as active. */
const HELD_QUIET_MS = 3000;
/** If drawing the whole screen takes longer than this, scale the old picture while zooming. */
const FAST_PAINT_MS = 8;
/** Keep the pen still for this long at the end of a line to neaten it. */
const SNAP_HOLD_MS = 550;
const SNAP_STILL = 5; // screen pixels
const TAP = 8; // screen pixels
const FLICK_DECAY_MS = 325;

export type Tool = 'pen' | 'shape' | 'eraser' | 'lasso' | 'text' | 'hand' | 'space';
type Mode = 'pen' | 'figure' | 'eraser' | 'lasso' | 'space';

export interface Eraser {
  /** Rub out whole strokes, or only the part under the eraser. */
  whole: boolean;
  /** Radius in screen pixels. */
  size: number;
}

/** Measurements of the last stroke, to check that a device delivers every pen point. */
export interface Readings {
  device: string;
  points: number;
  perSecond: number;
  longestGapMs: number;
  medianLagMs: number;
}

/** Draws what is behind the ink on PDF pages. */
export interface Backing {
  /** The pages near the screen, most important first, and how sharp they need to be. */
  want(pages: { page: Page; scale: number; seen: Box }[]): void;
  /** Draw a page whose corner is at (x, y), in pixels. */
  draw(ctx: CanvasRenderingContext2D, page: Page, x: number, y: number, scale: number): void;
}

/** What the page view asks of the open note. */
export interface Host {
  /** Fetch a page's ink, then call setStrokes. */
  need(page: string): void;
  /** Save changes the user made, as one undo step. */
  change(changes: { page: string; change: InkChange }[]): void;
  /** The view moved or zoomed. */
  onView(view: View): void;
  onCurrentPage(page: string): void;
  onNear(pages: string[]): void;
  onSelection(box: Box | null): void;
  /** A tap with the text tool, in page units. */
  onTap(page: string, x: number, y: number): void;
  /** A tap with the lasso where there is no ink, in page units. */
  onPick(page: string, x: number, y: number): void;
  /** Move everything below y down by this much, or up if it is negative. */
  onSpace(page: string, y: number, by: number): void;
  /** The pen's side button or eraser end came into use, or stopped being used. */
  onHeld(held: boolean): void;
  onReadings?(r: Readings): void;
}

interface Slot {
  page: Page;
  x: number;
  y: number;
  strokes: InkStroke[] | null;
}

interface Live {
  id: number;
  mode: Mode;
  slot: Slot;
  stroke: InkStroke;
  snapped: boolean;
  /** In world units. */
  from: Point;
  last: Point;
  times: number[];
  lags: number[];
  device: string;
}

interface Selection {
  slot: Slot;
  strokes: InkStroke[];
  box: Box;
}

let clipboard: { strokes: InkStroke[]; box: Box } | null = null;

/** A scrolling stack of pages to write on. World units run across all of them. */
export class PageView {
  tool: Tool = 'pen';
  pen: Pen = { kind: 'fountain', color: '#1b2a4a', width: 2.6 };
  eraser: Eraser = { whole: true, size: 11 };
  fingerDraws = false;
  /** Holding the pen's side button erases. Its eraser end always does. */
  buttonErases = true;
  /** Holding the pen still at the end of a line makes it neat. */
  straightens = true;
  /** What the shape tool draws. Null turns a rough drawing into the shape it looks like. */
  figure: Figure | null = null;
  /** Draws the pictures of a page, in page units, under the ink. */
  pictures: { draw(ctx: CanvasRenderingContext2D, page: string): void } | null = null;
  private backing: Backing | null = null;
  /** True while the user is writing or moving, so that heavy work can wait. */
  busy = false;
  /** Moves with the pages. For typed text and anything else that is not ink. */
  readonly overlay = document.createElement('div');

  private readonly host: Host;
  private readonly stage: HTMLElement;
  private readonly canvas = document.createElement('canvas');
  // The browser's low-latency canvas mode is left off: lag built up with it on the test tablet.
  private readonly screen = this.canvas.getContext('2d', { alpha: false })!;
  /** Everything final: desk, paper and finished ink, exactly as on screen. */
  private readonly dry = document.createElement('canvas');
  private readonly dryCtx = this.dry.getContext('2d', { alpha: false })!;
  private dryView: View = { scale: 1, x: 0, y: 0 };

  private slots: Slot[] = [];
  private content: Size = { w: 1, h: 1 };
  private asked = new Set<string>();
  private marks = new Map<string, Box[]>();
  private current = '';
  private near = '';
  private fitted = false;

  private view: View = { scale: 1, x: 0, y: 0 };
  private size: Size = { w: 1, h: 1 };
  private dpr = 1;
  private paintMs = 0;
  private frame = 0;
  private settle = 0;
  private calm = 0;
  private live: Live | null = null;
  /** The world area holding temporary ink that must be wiped on the next update. */
  private temporary: Box | null = null;
  private snapTimer = 0;
  private snapFrom: Point | null = null;

  /** What the eraser has done since it touched the page. */
  private erased = new Map<Slot, { remove: Set<string>; set: Map<string, InkStroke> }>();

  private selection: Selection | null = null;
  private readonly frameBox = document.createElement('div');
  private drag: { id: number; from: Point; to: Point; scale: number; picture: HTMLCanvasElement } | null = null;

  private fingers = new Map<number, { x: number; y: number }>();
  private gestureStart: { time: number; view: View } | null = null;
  private trail: { time: number; x: number; y: number }[] = [];
  private flick = 0;
  private tap: { id: number; x: number; y: number } | null = null;
  private penSeen = -Infinity;
  private readonly sheet = new HeldSheet();
  private heldShown = false;
  private heldLast: Point | null = null;
  private heldQuiet = 0;
  private panning: { id: number; x: number; y: number } | null = null;
  private readonly listening = new AbortController();
  private readonly watcher = new ResizeObserver(() => this.resize());

  constructor(stage: HTMLElement, host: Host) {
    this.stage = stage;
    this.host = host;
    this.overlay.className = 'overlay';
    this.frameBox.className = 'selection';
    this.frameBox.innerHTML = '<i></i>';
    stage.append(this.canvas, this.sheet.element, this.overlay);
    this.resize();
    this.watcher.observe(stage);

    const { signal } = this.listening;
    document.addEventListener('selectionchange', () => this.heldStroke(), { signal });
    stage.addEventListener('pointerdown', (e) => this.down(e), { signal });
    stage.addEventListener('pointermove', (e) => this.move(e), { signal });
    stage.addEventListener('pointerup', (e) => this.up(e), { signal });
    stage.addEventListener('pointercancel', (e) => this.up(e), { signal });
    stage.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    stage.addEventListener('wheel', (e) => this.wheel(e), { passive: false, signal });
    // While typing, the browser scrolls the stage to show the cursor. The pages have to move instead.
    stage.addEventListener('scroll', () => {
      const { scrollLeft: x, scrollTop: y } = stage;
      if (!x && !y) return;
      stage.scrollTo(0, 0);
      this.setView({ ...this.view, x: this.view.x - x, y: this.view.y - y });
    }, { signal });
  }

  /** Stop listening and take the pages off the screen. */
  destroy(): void {
    if (this.live) this.finish();
    this.commitErased();
    this.listening.abort();
    this.watcher.disconnect();
    for (const timer of [this.settle, this.calm, this.heldQuiet, this.snapTimer]) clearTimeout(timer);
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.flick);
    this.canvas.remove();
    this.sheet.element.remove();
    this.overlay.remove();
  }

  // ------------------------------------------------------------------ pages

  setPages(pages: Page[]): void {
    const old = new Map(this.slots.map((s) => [s.page.id, s]));
    const anchor = old.get(this.current);
    const w = Math.max(1, ...pages.map((p) => p.w));
    let y = 0;
    this.slots = pages.map((page) => {
      const slot = old.get(page.id) ?? { page, x: 0, y: 0, strokes: null };
      Object.assign(slot, { page, x: (w - page.w) / 2, y });
      y += page.h + GAP;
      return slot;
    });
    this.content = { w, h: Math.max(1, y - GAP) };
    if (this.selection && !this.slots.includes(this.selection.slot)) this.clearSelection();
    if (!this.fitted && pages.length) {
      this.fitted = true;
      this.fit();
    }
    // Stay at the same place on the same page when pages before it come or go.
    const now = anchor && this.slots.includes(anchor) ? anchor : undefined;
    if (now && anchorAt.has(now)) {
      const moved = anchorAt.get(now)!;
      this.view = { ...this.view, x: this.view.x - (now.x - moved.x) * this.view.scale, y: this.view.y - (now.y - moved.y) * this.view.scale };
    }
    for (const s of this.slots) anchorAt.set(s, { x: s.x, y: s.y });
    this.setView(this.view);
    this.paintAll();
  }

  setStrokes(id: string, strokes: InkStroke[]): void {
    const slot = this.slot(id);
    if (!slot) return;
    slot.strokes = strokes;
    const s = this.selection;
    if (s?.slot === slot && !this.drag) {
      const now = strokes.filter((n) => s.strokes.some((o) => o.id === n.id));
      this.select(slot, now);
    }
    this.repaint(this.boxOf(slot));
  }

  /** Words to point out, in page units. */
  setMarks(marks: Map<string, Box[]>): void {
    this.marks = marks;
    this.repaint(this.wholeScreen());
  }

  setBacking(backing: Backing | null): void {
    this.backing = backing;
    if (backing) this.lookAhead();
    this.repaint(this.wholeScreen());
  }

  get writing(): boolean { return this.live !== null; }

  /** True from the start of any stroke or drag until shortly after it. */
  get occupied(): boolean { return this.busy || this.live !== null || this.drag !== null; }

  /** Something behind the ink, such as a PDF page, is ready to be drawn. */
  pageReady(id: string): void {
    const slot = this.slot(id);
    if (slot) this.repaint(this.boxOf(slot));
  }

  place(id: string): { x: number; y: number } | undefined {
    const slot = this.slot(id);
    return slot && { x: slot.x, y: slot.y };
  }

  /** Bring a page, or a spot on it, onto the screen. */
  goTo(id: string, spot?: { x: number; y: number }): void {
    const slot = this.slot(id);
    if (!slot) return;
    this.stopFlick();
    const { scale } = this.view;
    const y = spot ? this.size.h * 0.35 - (slot.y + spot.y) * scale : MARGINS.top - slot.y * scale;
    const x = spot ? this.size.w * 0.4 - (slot.x + spot.x) * scale : this.view.x;
    this.setView({ scale, x, y });
  }

  fit(): void {
    const page = this.slot(this.current)?.page ?? this.slots[0]?.page;
    if (!page) return;
    const scale = isCanvas(page) ? 1 : fitWidth(page.w, this.size);
    const top = this.slot(this.current)?.y ?? 0;
    this.setView({ scale, x: (this.size.w - this.content.w * scale) / 2, y: MARGINS.top - top * scale });
    if (isCanvas(page)) this.setView({ scale, x: 24, y: MARGINS.top });
  }

  zoomBy(factor: number): void {
    this.setView(zoomAt(this.view, factor, this.size.w / 2, this.size.h / 2));
  }

  panBy(dx: number, dy: number): void {
    this.stopFlick();
    this.setView({ ...this.view, x: this.view.x - dx, y: this.view.y - dy });
  }

  get height(): number { return this.size.h; }

  /** The page and spot at the middle of the screen, for adding things. */
  middle(): { page: string; x: number; y: number } | null {
    const at = toWorld(this.view, this.size.w / 2, this.size.h * 0.4);
    const slot = this.slotAt(at) ?? this.slot(this.current);
    return slot ? { page: slot.page.id, x: at.x - slot.x, y: Math.min(slot.page.h - 40, Math.max(20, at.y - slot.y)) } : null;
  }

  /** Draw everything again, after the theme changed. */
  refresh(): void {
    this.flush();
    this.paintAll();
  }

  private dark = (slot: Slot): boolean => shade.dark && !slot.page.pdf;

  /** 2 is the pen's side button and 32 its eraser end. Our Android app reports the button as 32 too. */
  private erasesWith(e: PointerEvent): boolean {
    const codes = this.buttonErases ? 2 | 32 : /android/i.test(navigator.userAgent) ? 0 : 32;
    return e.pointerType === 'pen' && (e.buttons & codes) !== 0;
  }

  private slot = (id: string) => this.slots.find((s) => s.page.id === id);
  private boxOf = (s: Slot): Box => ({ x0: s.x, y0: s.y, x1: s.x + s.page.w, y1: s.y + s.page.h });

  private slotAt(p: { x: number; y: number }): Slot | undefined {
    return this.slots.find((s) => p.y >= s.y && p.y <= s.y + s.page.h && p.x >= s.x && p.x <= s.x + s.page.w);
  }

  /** Ask for whatever the pages near the screen still need. */
  private lookAhead(): void {
    const seen = this.wholeScreen();
    const tall = seen.y1 - seen.y0;
    const around = { ...seen, y0: seen.y0 - tall, y1: seen.y1 + tall };
    const near = this.slots.filter((s) => boxesTouch(this.boxOf(s), around));
    for (const s of near) {
      if (s.strokes || this.asked.has(s.page.id)) continue;
      this.asked.add(s.page.id);
      this.host.need(s.page.id);
    }
    const line = seen.y0 + tall * 0.4;
    const current = near.find((s) => s.y + s.page.h + GAP > line) ?? near[near.length - 1];
    if (current && current.page.id !== this.current) {
      this.current = current.page.id;
      this.host.onCurrentPage(this.current);
    }
    const ids = near.map((s) => s.page.id);
    if (ids.join() !== this.near) {
      this.near = ids.join();
      this.host.onNear(ids);
    }
    const middle = (seen.y0 + seen.y1) / 2;
    const far = (s: Slot) => (boxesTouch(this.boxOf(s), seen) ? 0 : 1e9) + Math.abs(s.y + s.page.h / 2 - middle);
    this.backing?.want(near.filter((s) => s.page.pdf).sort((a, b) => far(a) - far(b)).map((s) => ({
      page: s.page,
      scale: this.view.scale * this.dpr,
      seen: { x0: seen.x0 - s.x, y0: seen.y0 - s.y, x1: seen.x1 - s.x, y1: seen.y1 - s.y },
    })));
  }

  // ---------------------------------------------------------------- drawing

  private resize(): void {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (!w || !h || (w === this.size.w && h === this.size.h && dpr === this.dpr)) return;
    const page = this.slot(this.current)?.page;
    const { scale, x, y } = this.view;
    const middle = this.size.w > 1 ? (w - this.size.w) / 2 : 0;
    // A page that filled the width still does after the screen is turned or a panel opens.
    const fitted = page && !isCanvas(page) && Math.abs(scale - fitWidth(page.w, this.size)) < 0.001;
    this.size = { w, h };
    const now = fitted ? fitWidth(page.w, this.size) : scale;
    this.dpr = dpr;
    for (const c of [this.canvas, this.dry]) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
    }
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.sheet.resize(w, h);
    this.setView(fitted
      ? { scale: now, x: (w - this.content.w * now) / 2, y: MARGINS.top - (MARGINS.top - y) * now / scale }
      : { scale, x: x + middle, y });
    this.paintAll();
  }

  private setView(v: View): void {
    const kept = keepInSight(v, this.content, this.size, MARGINS);
    // Whole pixels, so that scrolling can reuse the picture it already has.
    const whole = (n: number) => Math.round(n * this.dpr) / this.dpr;
    this.view = { scale: kept.scale, x: whole(kept.x), y: whole(kept.y) };
    this.resting(false);
    this.frame ||= requestAnimationFrame(() => this.paintFrame());
  }

  private resting(now: boolean): void {
    this.busy = !now;
    clearTimeout(this.calm);
    if (!now) this.calm = window.setTimeout(() => { if (!this.live) this.busy = false; }, 150);
  }

  private paintFrame(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.view.scale === this.dryView.scale) this.paintScrolled();
    else if (this.paintMs < FAST_PAINT_MS) this.paintAll();
    else this.paintZoomed();
    this.placeOverlay();
    this.lookAhead();
    this.host.onView(this.view);
  }

  private placeOverlay(): void {
    const { scale, x, y } = this.view;
    this.overlay.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    this.overlay.style.setProperty('--px', `${1 / scale}px`);
    this.overlay.style.setProperty('--k', String(1 / scale));
  }

  private useWorld(ctx: CanvasRenderingContext2D, v: View): void {
    const s = v.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, v.x * this.dpr, v.y * this.dpr);
  }

  /** Draw in a page's own units, and only inside it. */
  private usePage(ctx: CanvasRenderingContext2D, slot: Slot, v = this.view): void {
    this.useWorld(ctx, v);
    ctx.translate(slot.x, slot.y);
    ctx.beginPath();
    ctx.rect(0, 0, slot.page.w, slot.page.h);
    ctx.clip();
  }

  /** World area to whole screen pixels, with a small margin, kept on the canvas. */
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
    const s = this.view.scale * this.dpr;
    const real = {
      x0: (r.x - this.view.x * this.dpr) / s, y0: (r.y - this.view.y * this.dpr) / s,
      x1: (r.x + r.w - this.view.x * this.dpr) / s, y1: (r.y + r.h - this.view.y * this.dpr) / s,
    };
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.fillStyle = shade.desk;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    const lifted = this.drag && this.selection ? new Set(this.selection.strokes) : null;
    for (const slot of this.slots) {
      if (!boxesTouch(this.boxOf(slot), real)) continue;
      const local = { x0: real.x0 - slot.x, y0: real.y0 - slot.y, x1: real.x1 - slot.x, y1: real.y1 - slot.y };
      ctx.save();
      this.useWorld(ctx, this.view);
      ctx.lineWidth = 2 / this.view.scale;
      ctx.strokeStyle = shade.edge;
      ctx.strokeRect(slot.x, slot.y, slot.page.w, slot.page.h);
      this.usePage(ctx, slot);
      const dark = this.dark(slot);
      if (slot.page.pdf) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, slot.page.w, slot.page.h);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.backing?.draw(ctx, slot.page, (slot.x * this.view.scale + this.view.x) * this.dpr, (slot.y * this.view.scale + this.view.y) * this.dpr, s);
        ctx.restore();
      } else {
        drawPaper(ctx, slot.page.paper, slot.page, local, dark);
      }
      this.pictures?.draw(ctx, slot.page.id);
      const marks = this.marks.get(slot.page.id);
      if (marks) {
        ctx.globalCompositeOperation = dark ? 'lighten' : 'darken';
        ctx.fillStyle = shade.mark;
        for (const m of marks) ctx.fillRect(m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0);
        ctx.globalCompositeOperation = 'source-over';
      }
      const strokes = slot.strokes ?? [];
      drawInk(ctx, lifted && slot === this.selection!.slot ? strokes.filter((k) => !lifted.has(k)) : strokes, local, dark);
      const live = this.live;
      if (live?.mode === 'pen' && live.slot === slot) {
        useInk(ctx, live.stroke, dark);
        for (let i = 0; i < live.stroke.points.length; i++) drawSegment(ctx, live.stroke, i);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private copyToScreen(area: Box): void {
    const r = this.pixels(area);
    if (!r.w || !r.h) return;
    this.screen.setTransform(1, 0, 0, 1, 0, 0);
    this.screen.globalCompositeOperation = 'source-over';
    this.screen.drawImage(this.dry, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  }

  private paintAll(): void {
    clearTimeout(this.settle);
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.placeOverlay();
      this.lookAhead();
      this.host.onView(this.view);
    }
    const start = performance.now();
    this.dryView = this.view;
    this.paintDry(this.wholeScreen());
    this.paintMs = performance.now() - start;
    this.temporary = null;
    this.copyToScreen(this.wholeScreen());
  }

  /** Move the picture and draw only the strip that came into view. */
  private paintScrolled(): void {
    const dx = Math.round((this.view.x - this.dryView.x) * this.dpr);
    const dy = Math.round((this.view.y - this.dryView.y) * this.dpr);
    const { width, height } = this.dry;
    if (Math.abs(dx) >= width || Math.abs(dy) >= height) return this.paintAll();
    if (!dx && !dy) return;
    this.dryCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.dryCtx.drawImage(this.dry, dx, dy);
    this.dryView = this.view;
    const all = this.wholeScreen();
    const s = this.view.scale * this.dpr;
    if (dy > 0) this.paintDry({ ...all, y1: all.y0 + dy / s });
    if (dy < 0) this.paintDry({ ...all, y0: all.y1 + dy / s });
    if (dx > 0) this.paintDry({ ...all, x1: all.x0 + dx / s });
    if (dx < 0) this.paintDry({ ...all, x0: all.x1 + dx / s });
    this.temporary = null;
    this.copyToScreen(all);
  }

  /** A quick stand-in while zooming a heavy page. A sharp repaint follows. */
  private paintZoomed(): void {
    const ctx = this.screen;
    const k = this.view.scale / this.dryView.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = shade.desk;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.useWorld(ctx, this.view);
    ctx.fillStyle = '#fff';
    const seen = this.wholeScreen();
    for (const slot of this.slots) {
      if (boxesTouch(this.boxOf(slot), seen)) ctx.fillRect(slot.x, slot.y, slot.page.w, slot.page.h);
    }
    ctx.setTransform(
      k, 0, 0, k,
      (this.view.x - this.dryView.x * k) * this.dpr,
      (this.view.y - this.dryView.y * k) * this.dpr,
    );
    ctx.drawImage(this.dry, 0, 0);
    clearTimeout(this.settle);
    this.settle = window.setTimeout(() => this.paintAll(), 120);
  }

  /** Redraw an area whose content changed. */
  private repaint(area: Box): void {
    if (this.frame) this.paintFrame();
    // While zooming, a full repaint is already on its way.
    if (this.view.scale !== this.dryView.scale) return;
    this.paintDry(area);
    this.copyToScreen(area);
    if (this.live) this.present();
  }

  /** Make sure the page is sharp and in place before the pen touches it. */
  private flush(): void {
    this.stopFlick();
    if (this.frame || this.dryView !== this.view) this.paintAll();
  }

  // ------------------------------------------------------------------ input

  private at(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Where an event is, in world units. */
  private point(e: PointerEvent): Point {
    const s = this.at(e);
    const w = toWorld(this.view, s.x, s.y);
    return { x: w.x, y: w.y, p: e.pointerType === 'pen' ? e.pressure : 0.5 };
  }

  private down(e: PointerEvent): void {
    const target = e.target as HTMLElement;
    const onSelection = this.frameBox.contains(target);
    if (target !== this.canvas && !onSelection && !this.sheet.element.contains(target)) return;
    // A touch may only be the palm, so it does not count.
    if (e.pointerType !== 'touch') this.hold(false);
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    this.stopFlick();
    this.stage.setPointerCapture(e.pointerId);
    if (e.pointerType === 'pen') {
      this.penSeen = performance.now();
      this.dropPalm();
    }
    if (onSelection && !this.live && !this.drag && (e.pointerType !== 'touch' || !this.fingers.size)) {
      return this.dragStart(e, target.tagName === 'I');
    }
    if (e.pointerType === 'touch') return this.fingerDown(e);
    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (!this.live) this.panning = { id: e.pointerId, ...this.at(e) };
      return;
    }
    const erases = this.erasesWith(e);
    if (this.tool === 'hand' && !erases) {
      if (!this.live) this.panning = { id: e.pointerId, ...this.at(e) };
      return;
    }
    if (!this.live) this.begin(e);
  }

  /**
   * Chrome on Android never reports the side button once the pen touches the page. It does while
   * the pen hovers, but with the tip's code, 1. Windows sends 2, and our Android app turns the pen
   * into an eraser, 32. Those two are handled in begin().
   */
  private noteHover(e: PointerEvent): void {
    if (this.live || this.drag) return;
    this.hold(this.buttonErases && e.buttons === 1);
    if (!this.sheet.on) return;
    // Hovering means the pen is up, so the last held stroke is over.
    this.heldLast = null;
    this.commitErased();
    this.sheet.clear();
    this.showEraser(this.point(e));
  }

  private hold(held: boolean): void {
    if (!held && this.sheet.on) {
      this.hideTemporary();
      this.commitErased();
    }
    if (!held) this.heldLast = null;
    if (held) this.flush();
    this.sheet.on = held;
    this.showHeld(held);
  }

  private showHeld(held: boolean): void {
    clearTimeout(this.heldQuiet);
    // The pen may leave without another event. The sheet stays, in case it is only resting.
    if (held) {
      this.heldQuiet = window.setTimeout(() => {
        if (this.live) return;
        this.commitErased();
        this.showHeld(false);
      }, HELD_QUIET_MS);
    }
    if (held === this.heldShown) return;
    this.heldShown = held;
    this.host.onHeld(held);
  }

  /** Erase along a stroke made with the side button held. */
  private heldStroke(): void {
    const seen = this.sheet.on ? this.sheet.read() : null;
    if (!seen) return;
    this.penSeen = performance.now();
    this.hold(true);
    const to = { ...toWorld(this.view, seen.to.x, seen.to.y), p: 0 };
    const from = this.heldLast ?? { ...toWorld(this.view, seen.from.x, seen.from.y), p: 0 };
    this.erase(from, to);
    this.heldLast = to;
    this.showEraser(to);
  }

  /** The pen has landed: forget any touching palm and undo what it just moved. */
  private dropPalm(): void {
    if (this.live?.device === 'touch') this.cancelLive();
    if (this.gestureStart && performance.now() - this.gestureStart.time < PALM_UNDO_MS) {
      this.setView(this.gestureStart.view);
    }
    this.fingers.clear();
    this.gestureStart = null;
    this.tap = null;
  }

  private fingerDown(e: PointerEvent): void {
    if (performance.now() - this.penSeen < PALM_GUARD_MS) return;
    if (this.drag || (this.live && this.live.device !== 'touch')) return;
    this.hold(false);
    if (this.fingers.size >= 2) return;
    const at = this.at(e);
    this.fingers.set(e.pointerId, at);
    this.trail = [];
    this.gestureStart ??= { time: performance.now(), view: this.view };
    this.tap = this.fingers.size === 1 && this.tool === 'text' ? { id: e.pointerId, ...at } : null;
    // Making space is done with a finger too, as nothing else would tell it from moving the page.
    const draws = this.tool === 'space' || (this.fingerDraws && this.tool !== 'text' && this.tool !== 'hand');
    if (draws && this.fingers.size === 1) this.begin(e);
    else this.cancelLive(); // a second finger means move, not draw
  }

  private begin(e: PointerEvent): void {
    const eraserHeld = this.erasesWith(e);
    if (this.tool === 'text' && !eraserHeld) {
      this.tap = { id: e.pointerId, ...this.at(e) };
      return;
    }
    this.flush();
    const mode: Mode = eraserHeld || this.tool === 'eraser' ? 'eraser'
      : this.tool === 'lasso' || this.tool === 'space' ? this.tool
        : this.tool === 'shape' && this.figure ? 'figure' : 'pen';
    this.showHeld(eraserHeld);
    this.clearSelection();
    const p = this.point(e);
    const slot = this.slotAt(p) ?? (mode === 'eraser' ? this.slots[0] : undefined);
    if (!slot) return;
    this.resting(false);
    this.live = {
      id: e.pointerId, mode, slot, stroke: newStroke(this.pen), snapped: false,
      from: p, last: p, times: [], lags: [], device: e.pointerType,
    };
    this.snapFrom = null;
    this.add([e]);
    this.present();
  }

  private move(e: PointerEvent): void {
    if (e.pointerType === 'pen') {
      this.penSeen = performance.now();
      this.noteHover(e);
    }
    if (this.tap?.id === e.pointerId) {
      const p = this.at(e);
      if (Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > TAP) this.tap = null;
    }
    if (this.drag?.id === e.pointerId) return this.dragMove(e);
    if (this.panning?.id === e.pointerId) {
      const p = this.at(e);
      const { x, y } = this.panning;
      this.panning = { id: e.pointerId, ...p };
      this.setView({ ...this.view, x: this.view.x + p.x - x, y: this.view.y + p.y - y });
      return;
    }
    if (this.live?.id === e.pointerId) {
      this.take(e);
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
    else if (!this.live) {
      this.trail.push({ time: e.timeStamp, ...to });
      this.setView({ ...this.view, x: this.view.x + to.x - from.x, y: this.view.y + to.y - from.y });
    }
  }

  private up(e: PointerEvent): void {
    if (this.panning?.id === e.pointerId) this.panning = null;
    if (this.drag?.id === e.pointerId) this.dragEnd();
    const alone = this.fingers.size === 1;
    if (this.fingers.delete(e.pointerId) && alone && e.type === 'pointerup') this.startFlick(e.timeStamp);
    this.trail = [];
    if (!this.fingers.size) this.gestureStart = null;
    if (e.pointerType === 'pen') this.penSeen = performance.now();
    if (this.live?.id === e.pointerId) this.finish();
    if (this.tap?.id === e.pointerId) {
      this.tap = null;
      const p = this.point(e);
      const slot = this.slotAt(p);
      if (slot && e.type === 'pointerup') this.host.onTap(slot.page.id, p.x - slot.x, p.y - slot.y);
    }
  }

  private startFlick(now: number): void {
    const recent = this.trail.filter((t) => now - t.time < 100);
    const [a, b] = [recent[0], recent[recent.length - 1]];
    if (!a || !b || b.time - a.time < 8) return;
    const start = { x: (b.x - a.x) / (b.time - a.time), y: (b.y - a.y) / (b.time - a.time) };
    if (Math.hypot(start.x, start.y) < 0.2) return;
    let last = performance.now();
    const step = (time: number) => {
      const passed = Math.min(50, Math.max(0, time - last));
      last = time;
      const slow = Math.exp(-passed / FLICK_DECAY_MS);
      const before = this.view;
      this.setView({ ...before, x: before.x + start.x * passed, y: before.y + start.y * passed });
      start.x *= slow;
      start.y *= slow;
      const stuck = this.view.x === before.x && this.view.y === before.y && passed > 0;
      this.flick = stuck || Math.hypot(start.x, start.y) < 0.02 ? 0 : requestAnimationFrame(step);
    };
    this.flick = requestAnimationFrame(step);
  }

  private stopFlick(): void {
    cancelAnimationFrame(this.flick);
    this.flick = 0;
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.live || this.drag) return;
    this.stopFlick();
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
    const { slot, stroke } = live;
    this.resting(false);
    if (live.mode === 'figure' || live.mode === 'space') {
      live.last = this.point(events[events.length - 1]!);
      if (live.mode === 'figure') {
        const on = (p: Point): Point => ({ x: p.x - slot.x, y: p.y - slot.y, p: 0.5 });
        live.stroke = redraw(stroke, figure(this.figure ?? 'line', on(live.from), on(live.last), stroke.width));
      }
      return;
    }
    const ctx = this.dryCtx;
    ctx.save();
    this.usePage(ctx, slot);
    useInk(ctx, stroke, this.dark(slot));
    const pad = strokeWidth(stroke, 1);
    for (const e of events) {
      live.times.push(e.timeStamp);
      const w = this.point(e);
      if (live.mode === 'eraser') {
        this.erase(live.last, w);
      } else if (!live.snapped) {
        const p = roundPoint({ x: w.x - slot.x, y: w.y - slot.y, p: w.p });
        const pts = stroke.points;
        const prev = pts[pts.length - 1];
        if (prev && prev.x === p.x && prev.y === p.y) continue;
        addPoint(stroke, p);
        if (live.mode === 'pen') {
          drawSegment(ctx, stroke, pts.length - 1);
          this.temporary ??= emptyBox();
          if (prev) growBox(this.temporary, slot.x + prev.x, slot.y + prev.y, pad);
          growBox(this.temporary, w.x, w.y, pad);
          this.watchStill(w);
        }
      }
      live.last = w;
    }
    ctx.restore();
    live.lags.push(performance.now() - events[events.length - 1]!.timeStamp);
  }

  /** Neaten the stroke if the pen now stays where it is. */
  private watchStill(p: Point): void {
    if (!this.straightens && this.tool !== 'shape') return;
    if (this.snapFrom && Math.hypot(p.x - this.snapFrom.x, p.y - this.snapFrom.y) * this.view.scale < SNAP_STILL) return;
    this.snapFrom = p;
    clearTimeout(this.snapTimer);
    this.snapTimer = window.setTimeout(() => this.snap(), SNAP_HOLD_MS);
  }

  private snap(): void {
    const live = this.live;
    if (live?.mode !== 'pen' || live.snapped) return;
    const shape = neaten(live.stroke.points);
    if (!shape) return;
    const before = live.stroke.box;
    live.stroke = redraw(live.stroke, shape);
    live.snapped = true;
    this.temporary = null;
    this.repaint(this.inWorld(live.slot, joinBoxes([before, live.stroke.box])));
  }

  private inWorld = (slot: Slot, b: Box): Box =>
    ({ x0: b.x0 + slot.x, y0: b.y0 + slot.y, x1: b.x1 + slot.x, y1: b.y1 + slot.y });

  private erase(from: Point, to: Point): void {
    const radius = this.eraser.size / this.view.scale;
    const swept = boxOf([from, to], radius);
    const areas: Box[] = [];
    for (const slot of this.slots) {
      if (!slot.strokes || !boxesTouch(this.boxOf(slot), swept)) continue;
      const a = { ...from, x: from.x - slot.x, y: from.y - slot.y };
      const b = { ...to, x: to.x - slot.x, y: to.y - slot.y };
      const kept: InkStroke[] = [];
      let hit = false;
      for (const s of slot.strokes) {
        const parts = this.eraser.whole ? (eraserHits(s, a, b, radius) ? [] : null) : cutStroke(s, a, b, radius);
        if (!parts) {
          kept.push(s);
          continue;
        }
        hit = true;
        areas.push(this.inWorld(slot, s.box));
        const log = this.erased.get(slot) ?? { remove: new Set(), set: new Map() };
        this.erased.set(slot, log);
        if (!log.set.delete(s.id)) log.remove.add(s.id);
        for (const part of parts) {
          const piece = redraw(s, part, { id: crypto.randomUUID() });
          log.set.set(piece.id, piece);
          kept.push(piece);
        }
      }
      if (hit) slot.strokes = kept;
    }
    if (!areas.length) return;
    const area = joinBoxes(areas);
    this.paintDry(area);
    this.copyToScreen(area);
  }

  private commitErased(): void {
    if (!this.erased.size) return;
    const changes = [...this.erased].map(([slot, log]) => ({
      page: slot.page.id, change: { set: [...log.set.values()], remove: [...log.remove] },
    }));
    this.erased.clear();
    this.host.change(changes);
  }

  /** Update only the part of the screen the pen has just changed. */
  private present(): void {
    const live = this.live;
    if (!live) return;
    if (live.mode === 'eraser') return this.showEraser(live.last);
    this.hideTemporary();
    const { slot, stroke } = live;
    const ctx = this.screen;
    ctx.save();
    this.usePage(ctx, slot);
    if (live.mode === 'lasso') {
      const px = 1 / this.view.scale;
      ctx.lineWidth = 2 * px;
      ctx.setLineDash([6 * px, 5 * px]);
      ctx.strokeStyle = this.dark(slot) ? '#b9a9f0' : '#5a4a94';
      ctx.beginPath();
      stroke.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      this.temporary = this.inWorld(slot, boxOf(stroke.points, 3 * px));
    } else if (live.mode === 'space') {
      const [a, b] = [live.from.y - slot.y, live.last.y - slot.y];
      ctx.fillStyle = b > a ? '#7a68b833' : '#b3262e22';
      ctx.fillRect(0, Math.min(a, b), slot.page.w, Math.abs(b - a));
      ctx.fillStyle = b > a ? '#7a68b8' : '#b3262e';
      ctx.fillRect(0, b - 1 / this.view.scale, slot.page.w, 2 / this.view.scale);
      this.temporary = { x0: slot.x, y0: slot.y + Math.min(a, b) - 3 / this.view.scale, x1: slot.x + slot.page.w, y1: slot.y + Math.max(a, b) + 3 / this.view.scale };
    } else if (live.mode === 'figure') {
      drawStroke(ctx, stroke, this.dark(slot));
      this.temporary = this.inWorld(slot, stroke.box);
    } else {
      useInk(ctx, stroke, this.dark(slot));
      drawTail(ctx, stroke);
      this.temporary = this.inWorld(slot, boxOf(stroke.points.slice(-2), strokeWidth(stroke, 1)));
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
    const r = this.eraser.size / this.view.scale;
    ctx.save();
    this.useWorld(ctx, this.view);
    ctx.lineWidth = 1.5 / this.view.scale;
    ctx.strokeStyle = '#857aa3';
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    this.temporary = boxOf([at], r + 2 / this.view.scale);
  }

  private finish(): void {
    const live = this.live!;
    clearTimeout(this.snapTimer);
    if (live.mode === 'pen' && this.tool === 'shape' && !live.snapped) this.snap();
    this.live = null;
    this.resting(false);
    if (live.mode === 'eraser') {
      if (this.tool !== 'eraser') this.showHeld(false);
      this.hideTemporary();
      this.commitErased();
      return;
    }
    if (live.mode === 'lasso') {
      this.hideTemporary();
      this.finishLasso(live);
      return;
    }
    const { slot, stroke } = live;
    if (live.mode === 'space') {
      this.hideTemporary();
      const by = live.last.y - live.from.y;
      if (Math.abs(by) * this.view.scale > TAP) this.host.onSpace(slot.page.id, live.from.y - slot.y, by);
      return;
    }
    if (live.mode === 'figure') {
      this.hideTemporary();
      if (Math.hypot(live.last.x - live.from.x, live.last.y - live.from.y) * this.view.scale < TAP) return;
      (slot.strokes ??= []).push(stroke);
      this.repaint(this.inWorld(slot, stroke.box));
      this.host.change([{ page: slot.page.id, change: { set: [stroke], remove: [] } }]);
      return;
    }
    if (stroke.points.length) {
      const ctx = this.dryCtx;
      ctx.save();
      this.usePage(ctx, slot);
      useInk(ctx, stroke, this.dark(slot));
      drawTail(ctx, stroke);
      ctx.restore();
      (slot.strokes ??= []).push(stroke);
      this.host.change([{ page: slot.page.id, change: { set: [stroke], remove: [] } }]);
      this.report(live);
    }
    this.hideTemporary();
  }

  private cancelLive(): void {
    if (!this.live) return;
    clearTimeout(this.snapTimer);
    this.live = null;
    this.commitErased();
    this.paintAll();
  }

  // -------------------------------------------------------------- selection

  private finishLasso({ slot, stroke }: Live): void {
    const loop = stroke.points;
    const strokes = slot.strokes ?? [];
    const box = boxOf(loop);
    if (Math.max(box.x1 - box.x0, box.y1 - box.y0) * this.view.scale < TAP) {
      const at = loop[0]!;
      const near = strokes.findLast((s) => eraserHits(s, at, at, 10 / this.view.scale));
      this.select(slot, near ? [near] : []);
      if (!near) this.host.onPick(slot.page.id, at.x, at.y);
    } else {
      this.select(slot, strokes.filter((s) => loopHolds(loop, box, s)));
    }
  }

  private select(slot: Slot, strokes: InkStroke[]): void {
    if (!strokes.length) return this.clearSelection();
    const box = joinBoxes(strokes.map((s) => s.box));
    this.selection = { slot, strokes, box };
    const w = this.inWorld(slot, box);
    Object.assign(this.frameBox.style, {
      left: `${w.x0}px`, top: `${w.y0}px`, width: `${w.x1 - w.x0}px`, height: `${w.y1 - w.y0}px`,
    });
    if (!this.frameBox.isConnected) this.overlay.append(this.frameBox);
    this.host.onSelection(w);
  }

  clearSelection(): void {
    if (!this.selection) return;
    this.selection = null;
    this.frameBox.remove();
    this.host.onSelection(null);
  }

  private dragStart(e: PointerEvent, resize: boolean): void {
    const { slot, strokes, box } = this.selection!;
    this.flush();
    const from = this.point(e);
    // A picture of the selection follows the pen, and the strokes themselves move at the end.
    const picture = document.createElement('canvas');
    const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
    const k = Math.min(this.view.scale * this.dpr, 4000 / Math.max(w, h));
    picture.width = Math.max(1, Math.ceil(w * k));
    picture.height = Math.max(1, Math.ceil(h * k));
    const ctx = picture.getContext('2d')!;
    ctx.setTransform(k, 0, 0, k, -box.x0 * k, -box.y0 * k);
    drawInk(ctx, strokes, undefined, this.dark(slot));
    this.frameBox.prepend(picture);
    this.drag = { id: e.pointerId, from, to: from, scale: resize ? 1 : 0, picture };
    this.repaint(this.inWorld(slot, box));
    this.host.onSelection(null);
  }

  private dragMove(e: PointerEvent): void {
    const drag = this.drag!;
    const { box } = this.selection!;
    drag.to = this.point(e);
    const { from, to } = drag;
    if (drag.scale) {
      const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
      const grown = ((w + to.x - from.x) * w + (h + to.y - from.y) * h) / (w * w + h * h);
      drag.scale = Math.min(20, Math.max(0.1, grown));
      this.frameBox.style.transform = `scale(${drag.scale})`;
    } else {
      this.frameBox.style.transform = `translate(${to.x - from.x}px, ${to.y - from.y}px)`;
    }
  }

  private dragEnd(): void {
    const { slot, strokes, box } = this.selection!;
    const { from, to, scale, picture } = this.drag!;
    this.drag = null;
    picture.remove();
    this.frameBox.style.transform = '';
    const k = scale || 1;
    let [dx, dy] = scale ? [0, 0] : [to.x - from.x, to.y - from.y];
    const middle = { x: slot.x + (box.x0 + box.x1) / 2 + dx, y: slot.y + (box.y0 + box.y1) / 2 + dy };
    const target = this.slotAt(middle) ?? slot;
    dx += slot.x - target.x;
    dy += slot.y - target.y;
    if (k === 1 && !dx && !dy) {
      this.repaint(this.inWorld(slot, box));
      return this.select(slot, strokes);
    }
    const moved = strokes.map((s) => redraw(s, s.points.map((p) => ({
      x: box.x0 + (p.x - box.x0) * k + dx, y: box.y0 + (p.y - box.y0) * k + dy, p: p.p,
    })), { width: Math.fround(s.width * k) }));
    this.replace(slot, strokes, target, moved);
  }

  /** Swap strokes for others, possibly on another page, and leave the new ones selected. */
  private replace(from: Slot, old: InkStroke[], to: Slot, strokes: InkStroke[]): void {
    const kept = new Set(strokes.map((s) => s.id));
    const remove = old.map((s) => s.id).filter((id) => from !== to || !kept.has(id));
    from.strokes = (from.strokes ?? []).filter((s) => !old.includes(s));
    to.strokes = [...(to.strokes ?? []), ...strokes].sort(drawOrder);
    this.host.change(from === to
      ? [{ page: from.page.id, change: { set: strokes, remove } }]
      : [{ page: from.page.id, change: { set: [], remove } }, { page: to.page.id, change: { set: strokes, remove: [] } }]);
    this.repaint(joinBoxes([
      ...old.map((s) => this.inWorld(from, s.box)), ...strokes.map((s) => this.inWorld(to, s.box)),
    ]));
    this.select(to, strokes);
  }

  deleteSelection(): void {
    const s = this.selection;
    if (s) this.replace(s.slot, s.strokes, s.slot, []);
  }

  recolorSelection(color: string): void {
    const s = this.selection;
    if (s) this.replace(s.slot, s.strokes, s.slot, s.strokes.map((k) => ({ ...k, color })));
  }

  copySelection(): void {
    if (this.selection) clipboard = { strokes: this.selection.strokes, box: this.selection.box };
  }

  duplicateSelection(): void {
    const s = this.selection;
    if (s) this.placeCopies(s.slot, s.strokes, 24, 24);
  }

  get canPaste(): boolean { return clipboard !== null; }

  paste(): void {
    const at = this.middle();
    const slot = at && this.slot(at.page);
    if (!clipboard || !slot) return;
    const { box, strokes } = clipboard;
    this.placeCopies(slot, strokes, at.x - (box.x0 + box.x1) / 2, at.y - (box.y0 + box.y1) / 2);
  }

  private placeCopies(slot: Slot, strokes: InkStroke[], dx: number, dy: number): void {
    const time = Date.now();
    const copies = [...strokes].sort(drawOrder).map((s, i) => redraw(
      s, s.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })), { id: crypto.randomUUID(), time: time + i / 1000 },
    ));
    this.replace(slot, [], slot, copies);
  }

  private report(live: Live): void {
    const t = live.times;
    if (t.length < 2 || !this.host.onReadings) return;
    let gap = 0;
    for (let i = 1; i < t.length; i++) gap = Math.max(gap, t[i]! - t[i - 1]!);
    const seconds = (t[t.length - 1]! - t[0]!) / 1000;
    const lags = [...live.lags].sort((a, b) => a - b);
    this.host.onReadings({
      device: live.device,
      points: t.length,
      perSecond: seconds > 0 ? Math.round((t.length - 1) / seconds) : 0,
      longestGapMs: Math.round(gap),
      medianLagMs: Math.round(lags[Math.floor(lags.length / 2)]! * 10) / 10,
    });
  }
}

/** Where each page was the last time pages were laid out. */
const anchorAt = new WeakMap<Slot, { x: number; y: number }>();
