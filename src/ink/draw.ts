import { boxesTouch, type Box, type Size } from './geometry.ts';
import { inkOnDark, markerOnDark, paperShown } from './shade.ts';
import { strokeWidth, type InkStroke } from './stroke.ts';
import { paperLines, type Paper } from '../pages/paper.ts';

type Ctx = CanvasRenderingContext2D;

/** Set colours and blending for a stroke. Undo with ctx.restore(). */
export function useInk(ctx: Ctx, s: InkStroke, dark = false): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const marker = s.kind === 'highlighter';
  ctx.strokeStyle = ctx.fillStyle = !dark ? s.color : marker ? markerOnDark(s.color) : inkOnDark(s.color);
  // Darken keeps whichever is darker, so ink shows through a highlighter, and a highlighter that
  // crosses itself does not get darker there. On dark paper the same goes for lighter.
  ctx.globalCompositeOperation = !marker ? 'source-over' : dark ? 'lighten' : 'darken';
}

/** Draw the part of the line that became final when point i arrived. */
export function drawSegment(ctx: Ctx, s: InkStroke, i: number): void {
  const pts = s.points;
  const b = pts[i]!;
  const a = pts[i - 1];
  if (!a) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, strokeWidth(s, b.p) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const before = pts[i - 2];
  ctx.lineWidth = strokeWidth(s, (a.p + b.p) / 2);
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

/** Draw from the last final position to the pen tip. */
export function drawTail(ctx: Ctx, s: InkStroke): void {
  const pts = s.points;
  const b = pts[pts.length - 1];
  if (!b) return;
  const a = pts[pts.length - 2] ?? b;
  ctx.lineWidth = strokeWidth(s, (a.p + b.p) / 2);
  ctx.beginPath();
  ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

export function drawStroke(ctx: Ctx, s: InkStroke, dark = false): void {
  ctx.save();
  useInk(ctx, s, dark);
  if (s.kind === 'fountain') {
    for (let i = 0; i < s.points.length; i++) drawSegment(ctx, s, i);
    drawTail(ctx, s);
  } else {
    // An even line can be drawn in one go, which is much faster.
    const pts = s.points;
    if (pts.length === 1) drawSegment(ctx, s, 0);
    else {
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!];
        ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
      const last = pts[pts.length - 1]!;
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawPaper(ctx: Ctx, paper: Paper, page: Size, area?: Box, dark = false): void {
  const { fill, line } = paperShown(paper, dark);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, page.w, page.h);
  const { lines, dots } = paperLines(paper, page, area);
  ctx.lineWidth = 1;
  ctx.strokeStyle = ctx.fillStyle = line;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of lines) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  for (const [x, y] of dots) ctx.fillRect(x - 1, y - 1, 2, 2);
}

export function drawInk(ctx: Ctx, strokes: Iterable<InkStroke>, area?: Box, dark = false): void {
  for (const s of strokes) if (!area || boxesTouch(s.box, area)) drawStroke(ctx, s, dark);
}
