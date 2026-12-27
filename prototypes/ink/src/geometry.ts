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
const EDGE = 80;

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

/** Stop the page from being dragged completely out of sight. */
export function keepInSight(v: View, page: Size, screen: Size): View {
  return {
    scale: v.scale,
    x: clamp(v.x, EDGE - page.w * v.scale, screen.w - EDGE),
    y: clamp(v.y, EDGE - page.h * v.scale, screen.h - EDGE),
  };
}

export function fitWidth(page: Size, screen: Size, top: number): View {
  const scale = clamp(Math.min((screen.w - 32) / page.w, 1.6), MIN_SCALE, MAX_SCALE);
  return { scale, x: (screen.w - page.w * scale) / 2, y: top };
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
