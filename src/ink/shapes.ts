import type { Point } from './geometry.ts';

const PRESSURE = 0.5;
const at = (x: number, y: number): Point => ({ x, y, p: PRESSURE });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Turn a rough drawing into the line, ellipse or straight-sided shape it looks like. */
export function neaten(points: Point[]): Point[] | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (size < 16) return null;
  // Measured in strides, so that a shaking hand does not add to the length.
  let length = 0;
  let from = first;
  for (const p of points) {
    if (distance(from, p) < size * 0.08) continue;
    length += distance(from, p);
    from = p;
  }
  length += distance(from, last);
  const gap = distance(first, last);
  if (gap > length * 0.92) return line(first, last);
  if (gap > length * 0.2) return null;

  let rx = (x1 - x0) / 2;
  let ry = (y1 - y0) / 2;
  const [cx, cy] = [x0 + rx, y0 + ry];
  if (Math.min(rx, ry) < 4) return line(first, last);

  const corners = findCorners(points, Math.hypot(rx, ry) * 0.16);
  // How far the drawing strays from an ellipse, as a share of its size.
  const stray = points.reduce((sum, p) => sum + Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1), 0) / points.length;
  if (stray < 0.075 || corners.length > 5 || corners.length < 3) {
    if (stray > 0.16) return null;
    if (Math.abs(rx - ry) < Math.max(rx, ry) * 0.15) rx = ry = (rx + ry) / 2;
    return ellipse(cx, cy, rx, ry);
  }
  if (corners.length === 4) {
    // Sides close to level and upright become exactly so.
    const straight = corners.every((c, i) => {
      const n = corners[(i + 1) % 4]!;
      const [dx, dy] = [Math.abs(n.x - c.x), Math.abs(n.y - c.y)];
      return Math.min(dx, dy) < Math.max(dx, dy) * 0.2;
    });
    if (straight) {
      let [w, h] = [rx, ry];
      if (Math.abs(w - h) < Math.max(w, h) * 0.12) w = h = (w + h) / 2;
      return polygon([at(cx - w, cy - h), at(cx + w, cy - h), at(cx + w, cy + h), at(cx - w, cy + h)]);
    }
  }
  return polygon(corners);
}

function line(a: Point, b: Point): Point[] {
  const angle = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  if (Math.min(angle, 180 - angle) < 4) return [at(a.x, a.y), at(b.x, a.y)];
  if (Math.abs(angle - 90) < 4) return [at(a.x, a.y), at(a.x, b.y)];
  return [at(a.x, a.y), at(b.x, b.y)];
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Point[] {
  const steps = Math.max(24, Math.min(120, Math.round((rx + ry) / 2)));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = (i / steps) * Math.PI * 2;
    return at(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
  });
}

/** Lines are drawn as curves between points, and a point given twice makes a sharp corner. */
const polygon = (corners: Point[]): Point[] =>
  [...corners, corners[0]!].flatMap((c) => [at(c.x, c.y), at(c.x, c.y)]);

function findCorners(points: Point[], tolerance: number): Point[] {
  // Start from the point furthest from the middle, which is a corner in any straight-sided shape.
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const middle = at(cx, cy);
  let start = 0;
  points.forEach((p, i) => { if (distance(p, middle) > distance(points[start]!, middle)) start = i; });
  const loop = [...points.slice(start), ...points.slice(0, start + 1)];

  const kept = new Set<number>();
  const split = (from: number, to: number) => {
    const [a, b] = [loop[from]!, loop[to]!];
    const span = distance(a, b);
    let far = 0;
    let index = -1;
    for (let i = from + 1; i < to; i++) {
      const p = loop[i]!;
      const off = span < 1 ? distance(p, a) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / span;
      if (off > far) [far, index] = [off, i];
    }
    if (far <= tolerance) return;
    kept.add(index);
    split(from, index);
    split(index, to);
  };
  split(0, loop.length - 1);
  return [loop[0]!, ...[...kept].sort((a, b) => a - b).map((i) => loop[i]!)];
}

// ------------------------------------------------------------- shapes from a list

export type Figure = 'line' | 'arrow' | 'arrows' | 'box' | 'ellipse' | 'triangle' | 'diamond' | 'axes';

/** A shape between the points where the pen landed and where it is now. `width` is that of the pen. */
export function figure(kind: Figure, from: Point, to: Point, width: number): Point[] {
  const [x0, x1] = [Math.min(from.x, to.x), Math.max(from.x, to.x)];
  const [y0, y1] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const sharp = (points: Point[]) => points.flatMap((p) => [p, p]);
  /** From the tip along both sides of an arrow's head and back to the tip. */
  const head = (tip: Point, tail: Point): Point[] => {
    const long = Math.min(10 + width * 3, distance(tip, tail) / 2);
    const angle = Math.atan2(tail.y - tip.y, tail.x - tip.x);
    const side = (turn: number) => at(tip.x + long * Math.cos(angle + turn), tip.y + long * Math.sin(angle + turn));
    return [tip, side(0.5), tip, side(-0.5), tip];
  };
  switch (kind) {
    case 'line': return line(from, to);
    case 'arrow':
    case 'arrows': {
      const [a, b] = line(from, to) as [Point, Point];
      return sharp([...(kind === 'arrows' ? head(a, b) : [a]), ...head(b, a)]);
    }
    case 'box': return polygon([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]);
    case 'ellipse': return ellipse(cx, cy, (x1 - x0) / 2, (y1 - y0) / 2);
    case 'triangle': return polygon([at(cx, y0), at(x1, y1), at(x0, y1)]);
    case 'diamond': return polygon([at(cx, y0), at(x1, cy), at(cx, y1), at(x0, cy)]);
    case 'axes': {
      const corner = at(x0, y1);
      return sharp([...head(at(x0, y0), corner), corner, ...head(at(x1, y1), corner)]);
    }
  }
}
