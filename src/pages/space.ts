import type { Size } from '../ink/geometry.ts';
import { redraw } from '../ink/stroke.ts';
import type { PageDoc } from './page-doc.ts';

/**
 * Move everything on a page that is below y down, or up if `by` is negative. On lined paper it moves
 * by whole lines, so that writing stays on them. Nothing leaves the page. Gives how far it moved.
 */
export function makeSpace(doc: PageDoc, page: Size, y: number, by: number, line: number | null): number {
  const strokes = doc.strokes().filter((s) => (s.box.y0 + s.box.y1) / 2 >= y);
  const pictures = doc.pictures().filter((p) => p.y + p.h / 2 >= y);
  const boxes = doc.boxes().filter((b) => b.y >= y);
  if (!strokes.length && !pictures.length && !boxes.length) return 0;
  const top = Math.min(...strokes.map((s) => s.box.y0), ...pictures.map((p) => p.y), ...boxes.map((b) => b.y));
  // How tall typed text is depends on the screen, so only its first line is sure to stay on the page.
  const bottom = Math.max(...strokes.map((s) => s.box.y1), ...pictures.map((p) => p.y + p.h), ...boxes.map((b) => b.y + (line ?? 32)));
  const lines = line ? Math.round(by / line) * line : by;
  const most = Math.max(0, page.h - bottom);
  const least = -Math.max(0, top);
  const whole = (n: number) => (line ? Math.trunc(n / line) * line : n);
  const moved = Math.min(whole(most), Math.max(whole(least), lines));
  if (!moved) return 0;
  doc.change({ set: strokes.map((s) => redraw(s, s.points.map((p) => ({ ...p, y: p.y + moved })))), remove: [] });
  for (const p of pictures) doc.setPicture(p.id, { y: p.y + moved });
  for (const b of boxes) doc.setBox(b.id, { y: b.y + moved });
  return moved;
}
