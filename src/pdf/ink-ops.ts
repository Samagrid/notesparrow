import type { Box } from '../ink/geometry.ts';
import { strokeWidth, type InkStroke } from '../ink/stroke.ts';
import type { Page } from '../pages/note-doc.ts';
import { PAPER_COLORS, paperLines } from '../pages/paper.ts';

// Page content written as PDF drawing commands, in page units with y going down.

const n = (v: number) => String(Math.round(v * 100) / 100);
const color = (hex: string) => [1, 3, 5].map((i) => String(Math.round(parseInt(hex.slice(i, i + 2), 16) / 255 * 1000) / 1000)).join(' ');

/** The same lines as `drawStroke` makes on screen. `darken` names the setting for highlighters. */
export function strokeOps(s: InkStroke, darken: string): string {
  const pts = s.points;
  if (!pts.length) return '';
  const out = [`q ${s.kind === 'highlighter' ? `/${darken} gs ` : ''}1 J 1 j ${color(s.color)} RG`];
  const first = pts[0]!;
  // Pieces of nearly the same width become one line, which keeps the file small.
  const width = (p: number) => Math.max(0.1, Math.round(strokeWidth(s, p) * 10) / 10);
  let w = width(pts.length > 1 ? (first.p + pts[1]!.p) / 2 : first.p);
  out.push(`${n(w)} w ${n(first.x)} ${n(first.y)} m`);
  if (pts.length === 1) out.push(`${n(first.x)} ${n(first.y)} l`);
  let [x, y] = [first.x, first.y];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    const now = width((a.p + b.p) / 2);
    if (now !== w) {
      w = now;
      out.push(`S ${n(w)} w ${n(x)} ${n(y)} m`);
    }
    const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    // PDF curves have two control points, so a curve with one is converted.
    out.push(`${n(x + (a.x - x) * 2 / 3)} ${n(y + (a.y - y) * 2 / 3)} ${n(mx + (a.x - mx) * 2 / 3)} ${n(my + (a.y - my) * 2 / 3)} ${n(mx)} ${n(my)} c`);
    [x, y] = [mx, my];
  }
  const last = pts[pts.length - 1]!;
  if (pts.length > 1) out.push(`${n(last.x)} ${n(last.y)} l`);
  out.push('S Q');
  return out.join('\n');
}

export function paperOps(page: Page, area: Box): string {
  const { fill, line } = PAPER_COLORS[page.paper.color];
  const { lines, dots } = paperLines(page.paper, page, area);
  return [
    `q ${color(fill)} rg ${n(area.x0)} ${n(area.y0)} ${n(area.x1 - area.x0)} ${n(area.y1 - area.y0)} re f`,
    `1 w ${color(line)} RG ${color(line)} rg`,
    ...lines.map(([x0, y0, x1, y1]) => `${n(x0)} ${n(y0)} m ${n(x1)} ${n(y1)} l`), lines.length ? 'S' : '',
    ...dots.map(([x, y]) => `${n(x - 1)} ${n(y - 1)} 2 2 re`), dots.length ? 'f' : '', 'Q',
  ].filter(Boolean).join('\n');
}

/** Turn a matrix around, so that it goes from page units to PDF units. */
export function invert([a, b, c, d, e, f]: number[]): number[] {
  const k = a! * d! - b! * c!;
  return [d! / k, -b! / k, -c! / k, a! / k, (c! * f! - d! * e!) / k, (b! * e! - a! * f!) / k];
}

/** Matrices keep more digits than positions, as any error in them is multiplied. */
export const matrixOp = (m: number[]) => `${m.map((v) => String(Math.round(v * 1e6) / 1e6)).join(' ')} cm`;
export const number = n;
