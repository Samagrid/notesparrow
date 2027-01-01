import { drawInk, drawPaper } from '../ink/draw.ts';
import { inkOnDark } from '../ink/shade.ts';
import { joinBoxes, type Box } from '../ink/geometry.ts';
import { textLines } from '../pages/outline.ts';
import type { PageDoc, TextBox } from '../pages/page-doc.ts';
import { gapOf, isCanvas } from '../pages/paper.ts';
import type { Page } from '../pages/note-doc.ts';
import { drawPictures } from './pictures.ts';

const FACE = '"Atkinson Hyperlegible Next Variable", sans-serif';
const INDENT = 26;
/** Plain text first, then headings 1 to 3, as on the page. */
const SIZES = [18, 27, 21, 18];

/** Draw a small picture of a page. `behind` draws the PDF page, if there is one. PDF pages are never dark. */
export function drawPage(
  canvas: HTMLCanvasElement, page: Page, doc: PageDoc | undefined, width: number, behind?: CanvasImageSource,
  images: Map<string, CanvasImageSource> = new Map(), dark = false,
): void {
  const strokes = doc?.strokes() ?? [];
  const pictures = doc?.pictures() ?? [];
  let area: Box = { x0: 0, y0: 0, x1: page.w, y1: page.h };
  if (isCanvas(page)) {
    // An endless page is far too big, so show the part that is used.
    const boxes = [...strokes.map((s) => s.box), ...pictures.map((p) => ({ x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h }))];
    const used = boxes.length ? joinBoxes(boxes) : { x0: 0, y0: 0, x1: 0, y1: 0 };
    const w = Math.max(800, used.x1 - used.x0 + 80);
    const x0 = Math.max(0, used.x0 - 40);
    const y0 = Math.max(0, used.y0 - 40);
    area = { x0, y0, x1: x0 + w, y1: y0 + w * 1.3 };
  }
  const k = width / (area.x1 - area.x0);
  canvas.width = Math.round(width);
  canvas.height = Math.round((area.y1 - area.y0) * k);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.setTransform(k, 0, 0, k, -area.x0 * k, -area.y0 * k);
  if (behind) ctx.drawImage(behind, 0, 0, page.w, page.h);
  else if (page.pdf) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, page.w, page.h);
  } else drawPaper(ctx, page.paper, page, area, dark);
  drawPictures(ctx, pictures, images);
  drawInk(ctx, strokes, area, dark);
  ctx.globalCompositeOperation = 'source-over';
  const ink = dark ? inkOnDark('#1b2a4a') : '#1b2a4a';
  const line = gapOf(page.paper);
  for (const box of doc?.boxes() ?? []) drawText(ctx, box, line, ink);
}

/** Typed text as it looks from far away: headings stand out, and lists and tables have their shape. */
function drawText(ctx: CanvasRenderingContext2D, box: TextBox, line: number, ink: string): void {
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  let top = box.y;
  for (const { text, heading, depth, mark, cells } of textLines(box.body)) {
    const size = SIZES[heading] ?? SIZES[0]!;
    ctx.font = `${heading ? 700 : 400} ${size}px ${FACE}`;
    const base = top + line * 0.7;
    if (cells) {
      const w = box.w / cells.length;
      cells.forEach((cell, i) => {
        ctx.strokeRect(box.x + i * w, top, w, line);
        ctx.fillText(cell, box.x + i * w + 8, base, w - 16);
      });
      top += line;
      continue;
    }
    const x = box.x + depth * INDENT;
    if (mark === 'bullet') {
      ctx.beginPath();
      ctx.arc(x - 12, base - size * 0.3, 3, 0, 7);
      ctx.fill();
    } else if (mark) {
      ctx.strokeRect(x - 22, base - size * 0.75, 14, 14);
      if (mark === 'done') ctx.fillRect(x - 22, base - size * 0.75, 14, 14);
    }
    let row = '';
    let y = base;
    for (const word of text.split(' ')) {
      if (row && ctx.measureText(`${row} ${word}`).width > box.w - depth * INDENT) {
        ctx.fillText(row, x, y);
        y += line;
        row = word;
      } else row = row ? `${row} ${word}` : word;
    }
    ctx.fillText(row, x, y);
    top = y + line * 0.3;
  }
}

// Pictures of first pages for the library. They can always be made again, so they are kept in the
// browser's own database on every device, apart from the notes.
let opened: Promise<IDBDatabase> | null = null;
const db = () => (opened ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('notesparrow-pictures', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('covers');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
}));

const listeners = new Map<string, Set<() => void>>();

export function onCover(item: string, tell: () => void): () => void {
  const set = listeners.get(item) ?? new Set();
  listeners.set(item, set.add(tell));
  return () => set.delete(tell);
}

export const COVER_WIDTH = 480;
/** The name that a note's dark picture is kept under. */
export const darkCover = (item: string) => `${item}/dark`;

/** Draw and keep the picture of a note's first page, light and dark, so that changing the theme is instant. */
export async function saveCovers(
  item: string, page: Page, doc: PageDoc, images: Map<string, CanvasImageSource>, behind?: CanvasImageSource,
): Promise<void> {
  const canvas = document.createElement('canvas');
  if (!page.pdf) {
    drawPage(canvas, page, doc, COVER_WIDTH, undefined, images, true);
    await saveCover(darkCover(item), canvas);
  }
  drawPage(canvas, page, doc, COVER_WIDTH, behind, images);
  await saveCover(item, canvas);
}

export async function saveCover(item: string, canvas: HTMLCanvasElement): Promise<void> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.85));
  const store = (await db()).transaction('covers', 'readwrite').objectStore('covers');
  await new Promise((done, failed) => {
    const request = store.put(blob, item);
    request.onsuccess = done;
    request.onerror = failed;
  });
  listeners.get(item)?.forEach((tell) => tell());
}

export async function coveredItems(): Promise<Set<string>> {
  const request = (await db()).transaction('covers').objectStore('covers').getAllKeys();
  return new Promise((done, failed) => {
    request.onsuccess = () => done(new Set(request.result as string[]));
    request.onerror = () => failed(request.error);
  });
}

export async function loadCover(item: string): Promise<Blob | undefined> {
  const store = (await db()).transaction('covers').objectStore('covers');
  return new Promise((done) => {
    const request = store.get(item);
    request.onsuccess = () => done(request.result);
    request.onerror = () => done(undefined);
  });
}
