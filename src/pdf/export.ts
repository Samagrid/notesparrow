import { BlendMode, ParseSpeeds, PDFDocument, StandardFonts, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { boxesTouch, joinBoxes, type Box } from '../ink/geometry.ts';
import { PageDoc, type Picture } from '../pages/page-doc.ts';
import type { Page } from '../pages/note-doc.ts';
import { isCanvas } from '../pages/paper.ts';
import type { Session } from '../pages/session.ts';
import type { Made } from '../storage/save-file.ts';
import type { Storage } from '../storage/storage.ts';
import { readPicture } from '../ui/pictures.ts';
import { lineOf } from '../ui/TextBoxes.tsx';
import { invert, matrixOp, number, paperOps, strokeOps } from './ink-ops.ts';
import type { PdfPages } from './pdf-pages.ts';
import { textPicture } from './text-picture.ts';

const POINTS = 72 / 96;
const PIECE = 4 * 1024 * 1024;
const DARKEN = 'NSDarken';

interface Job {
  name: string;
  file?: string;
  session: Session;
  pdf: PdfPages | null;
  storage: Storage;
  onProgress: (done: number) => void;
}

/** Make a PDF of every page, with ink and typed text in place. */
export async function makePdf({ name, file, session, pdf, storage, onProgress }: Job): Promise<Made> {
  const pages = session.list;
  const numbers = pages.flatMap((p) => (p.pdf ? [p.pdf] : []));
  let out: PDFDocument;
  let added: PDFPage[];
  let adding = false;
  if (file && numbers.length) {
    if (!pdf) throw new Error('The PDF is still being opened. Try again in a moment.');
    const bytes = await readAll(file, storage);
    onProgress(0.1);
    const parts = await place(bytes, pages, numbers, pdf.pdf.numPages);
    ({ out, added, adding } = parts);
  } else {
    out = await PDFDocument.create();
    added = [];
    for (const page of pages) added.push(out.addPage(paperSize(page, await areaOf(page, session, storage))));
  }
  if (!adding) out.setTitle(name);
  onProgress(0.2);

  let font: PDFFont | null = null;
  const helvetica = async () => (font ??= await out.embedFont(StandardFonts.Helvetica));
  for (const [i, page] of pages.entries()) {
    const doc = session.pages.get(page.id) ?? await PageDoc.open(page.id, storage);
    if (!page.pdf || !doc.empty) await drawOn(out, added[i]!, page, doc, storage, helvetica, page.pdf && pdf ? await pdf.matrix(page.pdf) : null);
    if (i % 8 === 0) {
      onProgress(0.2 + 0.6 * (i + 1) / pages.length);
      await new Promise((done) => setTimeout(done)); // let the screen keep up
    }
  }
  onProgress(0.8);
  const made = adding
    ? { original: file, bytes: await out.saveIncremental(out.context.snapshot!) }
    : { bytes: await out.save({ addDefaultPage: false, updateFieldAppearances: false }) };
  onProgress(1);
  return made;
}

async function readAll(file: string, storage: Storage): Promise<Uint8Array> {
  const bytes = new Uint8Array(await storage.fileSize(file));
  for (let at = 0; at < bytes.length; at += PIECE) {
    bytes.set(await storage.readFile(file, at, Math.min(bytes.length, at + PIECE)), at);
  }
  return bytes;
}

/**
 * With every page still there in its first order, the changes are added after the untouched
 * original, which keeps its links, contents list and forms. Otherwise the pages are copied to a
 * new file, so that a deleted page is really gone.
 */
async function place(bytes: Uint8Array, pages: Page[], numbers: number[], count: number) {
  const complete = numbers.length === count && numbers.every((no, i) => no === i + 1);
  const options = { parseSpeed: ParseSpeeds.Fast, updateMetadata: false };
  let locked = false;
  if (complete) {
    const out = await PDFDocument.load(bytes, { ...options, forIncrementalUpdate: true, ignoreEncryption: true });
    locked = out.isEncrypted;
    if (!locked) {
      const own = out.getPages();
      const added = pages.map((page, i) => (page.pdf ? own[page.pdf - 1]! : out.insertPage(i, paperSize(page, whole(page)))));
      return { out, added, adding: true };
    }
  }
  const source = await PDFDocument.load(bytes, options).catch(() => PDFDocument.load(bytes, { ...options, password: '' }));
  const out = await PDFDocument.create();
  const copies = await out.copyPages(source, numbers.map((no) => no - 1));
  const added = pages.map((page) => (page.pdf ? out.addPage(copies.shift()!) : out.addPage(paperSize(page, whole(page)))));
  return { out, added, adding: false };
}

const pictureBox = (p: Picture): Box => ({ x0: p.x, y0: p.y, x1: p.x + p.w, y1: p.y + p.h });
const whole = (page: Page): Box => ({ x0: 0, y0: 0, x1: page.w, y1: page.h });
const paperSize = (_: Page, area: Box): [number, number] => [(area.x1 - area.x0) * POINTS, (area.y1 - area.y0) * POINTS];

/** The part of a page to export: all of it, or only the used part of an endless one. */
async function areaOf(page: Page, session: Session, storage: Storage): Promise<Box> {
  if (!isCanvas(page)) return whole(page);
  const doc = session.pages.get(page.id) ?? await PageDoc.open(page.id, storage);
  const boxes = [
    ...doc.strokes().map((s) => s.box),
    ...doc.pictures().map(pictureBox),
    // The height of typed text is not known here, so allow for its lines.
    ...doc.boxes().map((b) => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + 60 + String(b.body).length * 18 * 14 / b.w })),
  ];
  const used = boxes.length ? joinBoxes(boxes) : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const [x0, y0] = [Math.max(0, used.x0 - 40), Math.max(0, used.y0 - 40)];
  return { x0, y0, x1: Math.min(page.w, Math.max(x0 + 794, used.x1 + 40)), y1: Math.min(page.h, Math.max(y0 + 560, used.y1 + 40)) };
}

async function drawOn(
  out: PDFDocument, target: PDFPage, page: Page, doc: PageDoc, storage: Storage, helvetica: () => Promise<PDFFont>, toPage: number[] | null,
): Promise<void> {
  const { context } = out;
  const { node } = target;
  let area = whole(page);
  if (!toPage && isCanvas(page)) {
    // Its size was already worked out from the same content.
    const { width, height } = target.getSize();
    const strokes = doc.strokes().map((s) => s.box);
    const all = [...strokes, ...doc.pictures().map(pictureBox), ...doc.boxes().map((b) => ({ x0: b.x, y0: b.y, x1: b.x, y1: b.y }))];
    const used = all.length ? joinBoxes(all) : { x0: 0, y0: 0 };
    const [x0, y0] = [Math.max(0, used.x0 - 40), Math.max(0, used.y0 - 40)];
    area = { x0, y0, x1: x0 + width / POINTS, y1: y0 + height / POINTS };
  }
  const matrix = toPage ? invert(toPage) : [POINTS, 0, 0, -POINTS, -area.x0 * POINTS, area.y1 * POINTS];
  const ops = ['q', matrixOp(matrix)];
  node.normalize();
  if (!toPage) ops.push(paperOps(page, area));
  for (const p of doc.pictures()) {
    const bytes = await readPicture(storage, p.file);
    if (!bytes) {
      // It has not arrived from the other device yet, so leave its frame.
      ops.push(`q 0.89 0.91 0.93 rg ${number(p.x)} ${number(p.y)} ${number(p.w)} ${number(p.h)} re f Q`);
      continue;
    }
    const image = await (bytes[0] === 0xff ? out.embedJpg(bytes) : out.embedPng(bytes));
    const name = node.newXObject('NSPicture', image.ref).decodeText();
    ops.push(`q ${number(p.w)} 0 0 ${number(-p.h)} ${number(p.x)} ${number(p.y + p.h)} cm /${name} Do Q`);
  }
  const strokes = doc.strokes().filter((s) => boxesTouch(s.box, area));
  let darken = DARKEN;
  if (strokes.some((s) => s.kind === 'highlighter')) {
    darken = node.newExtGState(DARKEN, context.obj({ Type: 'ExtGState', BM: BlendMode.Darken })).decodeText();
  }
  for (const s of strokes) ops.push(strokeOps(s, darken));
  for (const box of doc.boxes()) {
    const p = await textPicture(box, lineOf(page));
    const image = await out.embedPng(p.png);
    const name = node.newXObject('NSText', image.ref).decodeText();
    ops.push(`q ${number(p.w)} 0 0 ${number(-p.h)} ${number(box.x)} ${number(box.y + p.h)} cm /${name} Do Q`);
    const font = await helvetica();
    const key = node.newFontDictionary('NSFont', font.ref).decodeText();
    const words = p.words.flatMap((w) => {
      try {
        const size = w.h * 0.75;
        const wide = font.widthOfTextAtSize(w.text, size) || 1;
        // Text setting 3 draws nothing, but the words can be searched and copied.
        return [`3 Tr /${key} ${number(size)} Tf ${number(w.w / wide * 100)} Tz 1 0 0 -1 ${number(box.x + w.x)} ${number(box.y + w.y + w.h * 0.78)} Tm ${font.encodeText(`${w.text} `)} Tj`];
      } catch {
        return []; // letters this font does not have
      }
    });
    if (words.length) ops.push(`BT ${words.join('\n')} ET`);
  }
  ops.push('Q');
  node.addContentStream(context.register(context.flateStream(ops.join('\n'))));
}
