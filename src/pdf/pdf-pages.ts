import type { Box } from '../ink/geometry.ts';
import type { Backing } from '../ink/page-view.ts';
import type { Page } from '../pages/note-doc.ts';
import type { Storage } from '../storage/storage.ts';
import { openStored, UNIT, type Pdf } from './open.ts';
import { boxesOf, joinRuns, type PageWords } from './words.ts';

/** The most pixels for one whole page, for the sharp part of a page, and for all kept pages. */
const PAGE_PIXELS = 6e6;
const DETAIL_PIXELS = 8e6;
const KEPT_PIXELS = 24e6;
const KEPT_SMALL = 60;
/** Wait this long after zooming before drawing pages again at the new size. */
const SETTLE_MS = 160;

interface Picture {
  canvas: HTMLCanvasElement;
  scale: number;
  /** Where the picture starts on the page, in its own pixels. */
  x: number;
  y: number;
}

interface Job {
  no: number;
  scale: number;
  /** Only this part, in pixels at this scale. */
  part?: { x: number; y: number; w: number; h: number };
  small?: Small;
  cancel?: () => void;
  cancelled?: boolean;
}

interface Small {
  no: number;
  width: number;
  done: (canvas: HTMLCanvasElement | undefined) => void;
}

interface Wanted { page: Page; no: number; scale: number; seen: Box | null }

export interface Chapter {
  title: string;
  depth: number;
  target: unknown;
}

const pixelsOf = (p: Picture) => p.canvas.width * p.canvas.height;
const blank = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0; }; // frees its memory at once

/** The pages of an open PDF, drawn one at a time with those on screen first. */
export class PdfPages implements Backing {
  /** A page's picture is ready or has become sharper. */
  onReady: (page: string) => void = () => {};
  /** Drawing pauses while this is true. */
  writing: () => boolean = () => false;

  readonly pdf: Pdf;
  /** Whole pages, the least recently used first. */
  private readonly whole = new Map<number, Picture>();
  private readonly detail = new Map<number, Picture>();
  private readonly smallOnes = new Map<string, HTMLCanvasElement>();
  private readonly words = new Map<number, Promise<PageWords>>();
  private readonly broken = new Set<number>();
  private readonly loaded = new Set<number>();
  private wanted: Wanted[] = [];
  private asks: Small[] = [];
  private running: Job | null = null;
  private scale = 0;
  private settled = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  private constructor(pdf: Pdf) {
    this.pdf = pdf;
  }

  static async open(file: string, storage: Storage): Promise<PdfPages> {
    return new PdfPages(await openStored(file, storage));
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.running?.cancel?.();
    this.asks.forEach((a) => a.done(undefined));
    [...this.whole.values(), ...this.detail.values()].forEach((p) => blank(p.canvas));
    this.smallOnes.clear();
    void this.pdf.loadingTask.destroy();
  }

  // ------------------------------------------------------------ on the screen

  want(pages: { page: Page; scale: number; seen: Box }[]): void {
    this.wanted = pages.map(({ page, scale, seen }) => {
      const part = { x0: Math.max(0, seen.x0), y0: Math.max(0, seen.y0), x1: Math.min(page.w, seen.x1), y1: Math.min(page.h, seen.y1) };
      return { page, no: page.pdf!, scale, seen: part.x0 < part.x1 && part.y0 < part.y1 ? part : null };
    });
    const scale = pages[0]?.scale ?? this.scale;
    if (scale !== this.scale) {
      this.scale = scale;
      this.settled = false;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.settled = true;
        this.next();
      }, SETTLE_MS);
    }
    const job = this.running;
    if (job && !job.small && !this.stillNeeded(job)) job.cancel?.();
    this.next();
  }

  draw(ctx: CanvasRenderingContext2D, page: Page, x: number, y: number, scale: number): void {
    const no = page.pdf!;
    const whole = this.whole.get(no);
    const small = whole ? undefined : [...this.smallOnes].find(([key]) => key.startsWith(`${no}/`))?.[1];
    if (small) ctx.drawImage(small, x, y, page.w * scale, page.h * scale);
    const detail = this.detail.get(no);
    // Once the sharp part has the right size, it is drawn pixel for pixel.
    for (const picture of [whole, detail]) {
      if (!picture) continue;
      const k = scale / picture.scale;
      if (k === 1) ctx.drawImage(picture.canvas, Math.round(x) + picture.x, Math.round(y) + picture.y);
      else ctx.drawImage(picture.canvas, x + picture.x * k, y + picture.y * k, picture.canvas.width * k, picture.canvas.height * k);
    }
  }

  private wholeScale = ({ page, scale }: Wanted) => Math.min(scale, Math.sqrt(PAGE_PIXELS / (page.w * page.h)));

  private stillNeeded(job: Job): boolean {
    const w = this.wanted.find((p) => p.no === job.no);
    if (!w) return false;
    if (job.part) return w.scale === job.scale && w.seen !== null && this.covers(job.part, w);
    return !this.whole.has(job.no) || !this.settled || job.scale === this.wholeScale(w);
  }

  private covers({ x, y, w, h }: { x: number; y: number; w: number; h: number }, { seen, scale }: Wanted): boolean {
    return x <= seen!.x0 * scale + 1 && y <= seen!.y0 * scale + 1 && x + w >= seen!.x1 * scale - 1 && y + h >= seen!.y1 * scale - 1;
  }

  /** The most useful thing to draw now. */
  private choose(): Job | undefined {
    const usable = this.wanted.filter((w) => !this.broken.has(w.no));
    const missing = (w: Wanted) => !this.whole.has(w.no);
    const wrong = (w: Wanted) => this.whole.get(w.no)!.scale !== this.wholeScale(w);
    const seen = usable.filter((w) => w.seen);
    let w = seen.find(missing);
    if (!w && this.settled) w = seen.find(wrong);
    if (!w && this.settled) {
      const unsharp = seen.find((p) => {
        if (this.wholeScale(p) === p.scale) return false;
        const d = this.detail.get(p.no);
        return !d || d.scale !== p.scale || !this.covers({ x: d.x, y: d.y, w: d.canvas.width, h: d.canvas.height }, p);
      });
      if (unsharp) return { no: unsharp.no, scale: unsharp.scale, part: this.around(unsharp) };
    }
    w ??= usable.find(missing) ?? (this.settled ? usable.find(wrong) : undefined);
    if (w) return { no: w.no, scale: this.wholeScale(w) };
    const small = this.asks.pop();
    return small && { no: small.no, scale: 0, small };
  }

  /** The part on screen, with a margin so that small movements stay sharp. */
  private around({ page, scale, seen }: Wanted): Job['part'] {
    const [sw, sh] = [(seen!.x1 - seen!.x0) * scale, (seen!.y1 - seen!.y0) * scale];
    const margin = Math.max(0, Math.min(0.3, (Math.sqrt(DETAIL_PIXELS / (sw * sh)) - 1) / 2));
    const x = Math.max(0, Math.floor(seen!.x0 * scale - sw * margin));
    const y = Math.max(0, Math.floor(seen!.y0 * scale - sh * margin));
    return {
      x, y,
      w: Math.min(Math.ceil(page.w * scale), Math.ceil(seen!.x1 * scale + sw * margin)) - x,
      h: Math.min(Math.ceil(page.h * scale), Math.ceil(seen!.y1 * scale + sh * margin)) - y,
    };
  }

  private next(): void {
    if (this.running || this.closed) return;
    const job = this.choose();
    if (!job) return;
    this.running = job;
    void this.run(job).finally(() => {
      this.running = null;
      this.next();
    });
  }

  private async run(job: Job): Promise<void> {
    const canvas = document.createElement('canvas');
    job.cancel = () => { job.cancelled = true; };
    try {
      const page = await this.pdf.getPage(job.no);
      this.loaded.add(job.no);
      if (job.cancelled) return;
      const plain = page.getViewport({ scale: UNIT });
      if (job.small) job.scale = job.small.width / plain.width;
      const { scale, part } = job;
      canvas.width = part?.w ?? Math.max(1, Math.ceil(plain.width * scale - 0.01));
      canvas.height = part?.h ?? Math.max(1, Math.ceil(plain.height * scale - 0.01));
      const task = page.render({
        canvas, viewport: page.getViewport({ scale: UNIT * scale }),
        ...(part && { transform: [1, 0, 0, 1, -part.x, -part.y] }),
      });
      job.cancel = () => {
        job.cancelled = true;
        task.cancel();
      };
      task.onContinue = (go: () => void) => {
        const wait = () => (this.writing() && !job.cancelled ? setTimeout(wait, 60) : go());
        wait();
      };
      await task.promise;
      if (this.closed) return blank(canvas);
      if (job.small) {
        this.keepSmall(job.no, job.small.width, canvas);
        job.small.done(canvas);
      } else {
        const list = part ? this.detail : this.whole;
        const old = list.get(job.no);
        list.delete(job.no);
        list.set(job.no, { canvas, scale, x: part?.x ?? 0, y: part?.y ?? 0 });
        const shown = this.wanted.find((w) => w.no === job.no);
        if (shown) this.onReady(shown.page.id);
        if (old) blank(old.canvas);
      }
    } catch (error) {
      blank(canvas);
      if (!job.cancelled) {
        console.error(`Could not draw PDF page ${job.no}`, error);
        this.broken.add(job.no);
      }
      job.small?.done(undefined);
    }
    this.forget();
  }

  /** Let go of pages that have not been on screen for a while. */
  private forget(): void {
    const near = new Set(this.wanted.map((w) => w.no));
    for (const w of [...this.wanted].reverse()) {
      const p = this.whole.get(w.no);
      if (!p) continue;
      this.whole.delete(w.no);
      this.whole.set(w.no, p);
    }
    let sum = [...this.whole.values()].reduce((n, p) => n + pixelsOf(p), 0);
    for (const [no, p] of this.whole) {
      if (sum <= KEPT_PIXELS) break;
      if (near.has(no)) continue;
      sum -= pixelsOf(p);
      blank(p.canvas);
      this.whole.delete(no);
    }
    for (const [no, p] of this.detail) {
      if (this.wanted.some((w) => w.no === no && w.seen && w.scale === p.scale)) continue;
      if (!this.settled && near.has(no)) continue;
      blank(p.canvas);
      this.detail.delete(no);
    }
    for (const no of this.loaded) {
      if (near.has(no) || this.running?.no === no && !this.running.small) continue;
      this.loaded.delete(no);
      void this.pdf.getPage(no).then((page) => page.cleanup()).catch(() => {});
    }
  }

  // --------------------------------------------------------- small pictures

  private keepSmall(no: number, width: number, canvas: HTMLCanvasElement): void {
    this.smallOnes.set(`${no}/${width}`, canvas);
    const oldest = this.smallOnes.keys().next().value;
    if (this.smallOnes.size > KEPT_SMALL && oldest) this.smallOnes.delete(oldest);
  }

  /** A small picture of a page, for thumbnails and covers. */
  small(no: number, width: number): Promise<HTMLCanvasElement | undefined> {
    const ready = this.smallOnes.get(`${no}/${width}`);
    if (ready || this.closed) return Promise.resolve(ready);
    return new Promise((done) => {
      this.asks.push({ no, width, done });
      this.next();
    });
  }

  // ------------------------------------------------------------------ words

  private wordsOn(no: number): Promise<PageWords> {
    let words = this.words.get(no);
    if (!words) {
      words = this.pdf.getPage(no).then((page) => page.getTextContent()).then((content) => joinRuns(content.items));
      this.words.set(no, words);
    }
    return words;
  }

  /** Where these words are on a page, in page units. */
  async find(no: number, words: string[]): Promise<Box[]> {
    return boxesOf(await this.wordsOn(no), words, await this.matrix(no));
  }

  /** From PDF units to page units, including any turning and cropping. */
  async matrix(no: number): Promise<number[]> {
    return (await this.pdf.getPage(no)).getViewport({ scale: UNIT }).transform;
  }

  // ---------------------------------------------------------------- contents

  async chapters(): Promise<Chapter[]> {
    type Node = { title: string; dest: unknown; items: Node[] };
    const list: Chapter[] = [];
    const add = (nodes: Node[], depth: number) => {
      for (const n of nodes) {
        if (n.dest) list.push({ title: n.title.trim() || 'Untitled', depth, target: n.dest });
        if (depth < 4) add(n.items, depth + 1);
      }
    };
    add(((await this.pdf.getOutline()) ?? []) as unknown as Node[], 0);
    return list;
  }

  /** The page number a chapter starts on. */
  async pageOf({ target }: Chapter): Promise<number | undefined> {
    const place = typeof target === 'string' ? await this.pdf.getDestination(target) : (target as unknown[]);
    const page = place?.[0];
    if (typeof page === 'number') return page + 1;
    return page ? (await this.pdf.getPageIndex(page as { num: number; gen: number })) + 1 : undefined;
  }
}
