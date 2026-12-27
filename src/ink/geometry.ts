// Pure geometry, with no browser APIs, so it can be tested directly.
// "World" units are page units: one unit is one CSS pixel at 100% zoom.

export interface Point {
  x: number;
  y: number;
  /** Pen pressure, 0 to 1. */
  p: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Stroke {
  points: Point[];
  box: Box;
}

/** screen = world * scale + offset */
export interface View {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 8;
/** How far a page wider than the screen can be pulled past its edge. */
const SLACK = 48;

export const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

export function growBox(box: Box, x: number, y: number, pad = 0): void {
  box.x0 = Math.min(box.x0, x - pad);
  box.y0 = Math.min(box.y0, y - pad);
  box.x1 = Math.max(box.x1, x + pad);
  box.y1 = Math.max(box.y1, y + pad);
}

export const boxesTouch = (a: Box, b: Box): boolean =>
  a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

export const toWorld = (v: View, sx: number, sy: number) => ({
  x: (sx - v.x) / v.scale,
  y: (sy - v.y) / v.scale,
});

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Zoom while keeping the page point under (sx, sy) where it is. */
export function zoomAt(v: View, factor: number, sx: number, sy: number): View {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
  const w = toWorld(v, sx, sy);
  return { scale, x: sx - w.x * scale, y: sy - w.y * scale };
}

/** Move and zoom so the page follows two fingers. */
export function pinch(
  v: View,
  a0: { x: number; y: number },
  b0: { x: number; y: number },
  a1: { x: number; y: number },
  b1: { x: number; y: number },
): View {
  const before = Math.hypot(a0.x - b0.x, a0.y - b0.y);
  const after = Math.hypot(a1.x - b1.x, a1.y - b1.y);
  const mx = (a0.x + b0.x) / 2;
  const my = (a0.y + b0.y) / 2;
  const zoomed = zoomAt(v, before > 0 ? after / before : 1, mx, my);
  return {
    scale: zoomed.scale,
    x: zoomed.x + (a1.x + b1.x) / 2 - mx,
    y: zoomed.y + (a1.y + b1.y) / 2 - my,
  };
}

/** Space kept clear of the toolbar above the first page and below the last. */
export interface Margins { top: number; bottom: number }

/** Keep the pages on screen: centred when they fit across, and never pulled out of sight. */
export function keepInSight(v: View, content: Size, screen: Size, margins: Margins): View {
  const w = content.w * v.scale;
  const h = content.h * v.scale;
  return {
    scale: v.scale,
    x: w <= screen.w ? (screen.w - w) / 2 : clamp(v.x, screen.w - w - SLACK, SLACK),
    y: clamp(v.y, Math.min(margins.top, screen.h - h - margins.bottom), margins.top),
  };
}

export function fitWidth(width: number, screen: Size): number {
  return clamp(Math.min((screen.w - 32) / width, 1.6), MIN_SCALE, MAX_SCALE);
}

function pointToSegment(px: number, py: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : clamp(((px - a.x) * dx + (py - a.y) * dy) / len, 0, 1);
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
}

const side = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  return Math.min(
    pointToSegment(a.x, a.y, c, d),
    pointToSegment(b.x, b.y, c, d),
    pointToSegment(c.x, c.y, a, b),
    pointToSegment(d.x, d.y, a, b),
  );
}

/** Does an eraser moved from a to b touch the stroke? */
export function eraserHits(stroke: Stroke, a: Point, b: Point, radius: number): boolean {
  const swept = emptyBox();
  growBox(swept, a.x, a.y, radius);
  growBox(swept, b.x, b.y, radius);
  if (!boxesTouch(swept, stroke.box)) return false;
  const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    if (segmentDistance(a, b, pts[i]!, pts[i + 1] ?? pts[i]!) <= radius) return true;
  }
  return false;
}

export const boxOf = (points: Point[], pad = 0): Box => {
  const box = emptyBox();
  for (const p of points) growBox(box, p.x, p.y, pad);
  return box;
};

export const joinBoxes = (boxes: Box[]): Box => {
  const all = emptyBox();
  for (const b of boxes) {
    growBox(all, b.x0, b.y0);
    growBox(all, b.x1, b.y1);
  }
  return all;
};

/**
 * Rub out only the part of a stroke that an eraser moved from a to b covers. Returns the parts that
 * are left, or null if it was missed.
 */
export function cutStroke(stroke: Stroke, a: Point, b: Point, radius: number): Point[][] | null {
  if (!eraserHits(stroke, a, b, radius)) return null;
  const parts: Point[][] = [];
  let part: Point[] = [];
  const end = () => {
    if (part.length > 1) parts.push(part);
    part = [];
  };
  const pts = stroke.points;
  const step = Math.max(radius / 4, 0.25);
  const keep = (p: Point) => {
    if (pointToSegment(p.x, p.y, a, b) <= radius) end();
    else part.push(p);
  };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[i + 1];
    keep(p);
    // Shapes have few points, so look between them too, but only near the eraser.
    if (!q || segmentDistance(p, q, a, b) > radius) continue;
    const between = Math.floor(Math.hypot(q.x - p.x, q.y - p.y) / step);
    for (let n = 1; n < between; n++) {
      const t = n / between;
      keep({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, p: p.p + (q.p - p.p) * t });
    }
  }
  end();
  return parts;
}

export function insideLoop(loop: Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!;
    const b = loop[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** A stroke counts as circled when most of it is inside the loop. */
export function loopHolds(loop: Point[], loopBox: Box, stroke: Stroke): boolean {
  if (!boxesTouch(loopBox, stroke.box)) return false;
  const inside = stroke.points.filter((p) => insideLoop(loop, p.x, p.y)).length;
  return inside > stroke.points.length * 0.6;
}
