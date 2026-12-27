import type { PageDoc, Picture } from '../pages/page-doc.ts';
import type { Storage } from '../storage/storage.ts';

/** Bigger pictures are made smaller, as they would only slow down syncing. */
const MOST = 2200;
const KEEP_AS_IS = 1.5 * 1024 * 1024;
/** Pictures ready to be drawn take a lot of memory, so only this many stay. */
const READY = 24;

/** A picture file as it is kept: always a JPEG or a PNG, without the place where a photo was taken. */
export async function preparePicture(file: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const source = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be read.'); });
  try {
    const k = Math.min(1, MOST / Math.max(source.width, source.height));
    const [w, h] = [Math.max(1, Math.round(source.width * k)), Math.max(1, Math.round(source.height * k))];
    if (file.type === 'image/png' && k === 1 && file.size < KEEP_AS_IS) return { blob: file, w, h };
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    const made = (type: string) => new Promise<Blob>((done, failed) => (
      canvas.toBlob((b) => (b ? done(b) : failed(new Error('This picture could not be read.'))), type, 0.9)));
    if (file.type !== 'image/jpeg') {
      const png = await made('image/png');
      if (png.size < KEEP_AS_IS) return { blob: png, w, h };
      ctx.globalCompositeOperation = 'destination-over'; // a JPEG cannot be see-through
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
    }
    return { blob: await made('image/jpeg'), w, h };
  } finally {
    source.close();
  }
}

export async function readPicture(storage: Storage, file: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!await storage.hasFile(file)) return null;
  return new Uint8Array(await storage.readFile(file, 0, await storage.fileSize(file)));
}

const loading = new Map<string, Promise<ImageBitmap | null>>();
const ready = new Map<string, ImageBitmap>();

/** Null while the file has not arrived on this device. */
export function loadPicture(storage: Storage, file: string): Promise<ImageBitmap | null> {
  let load = loading.get(file);
  if (!load) {
    load = readPicture(storage, file).then((bytes) => bytes && createImageBitmap(new Blob([bytes])));
    loading.set(file, load);
    load.then((bitmap) => {
      if (!bitmap) return loading.delete(file);
      ready.set(file, bitmap);
      for (const old of ready.keys()) {
        if (ready.size <= READY) break;
        ready.delete(old);
        loading.delete(old);
      }
    }, () => loading.delete(file));
  }
  return load;
}

/** Load what a page needs before drawing a small picture of it. */
export async function picturesOn(doc: PageDoc, storage: Storage): Promise<Map<string, CanvasImageSource>> {
  const files = [...new Set(doc.pictures().map((p) => p.file))];
  const all = await Promise.all(files.map(async (f) => [f, await loadPicture(storage, f).catch(() => null)] as const));
  return new Map(all.filter((pair): pair is [string, ImageBitmap] => pair[1] !== null));
}

/** Draw pictures in page units. One that is not there yet shows as an empty frame. */
export function drawPictures(ctx: CanvasRenderingContext2D, pictures: Picture[], images: { get(file: string): CanvasImageSource | undefined }): void {
  ctx.imageSmoothingQuality = 'high';
  for (const p of pictures) {
    const image = images.get(p.file);
    if (image) ctx.drawImage(image, p.x, p.y, p.w, p.h);
    else {
      ctx.fillStyle = '#e4e8ee';
      ctx.fillRect(p.x, p.y, p.w, p.h);
    }
  }
}

/** Draws the pictures of an open note, and loads them when they come into view. */
export class PictureLayer {
  /** A picture that is being moved, and so is shown by something else. */
  hidden = '';
  private readonly storage: Storage;
  private readonly docOf: (page: string) => PageDoc | undefined;
  private readonly onReady: (page: string) => void;
  private readonly asked = new Set<string>();

  constructor(storage: Storage, docOf: (page: string) => PageDoc | undefined, onReady: (page: string) => void) {
    this.storage = storage;
    this.docOf = docOf;
    this.onReady = onReady;
  }

  /** Look again for files that had not arrived. */
  retry(): void {
    this.asked.clear();
  }

  draw(ctx: CanvasRenderingContext2D, page: string): void {
    const pictures = this.docOf(page)?.pictures().filter((p) => p.id !== this.hidden);
    if (!pictures?.length) return;
    drawPictures(ctx, pictures, ready);
    for (const { file } of pictures) {
      const key = `${page}/${file}`;
      if (ready.has(file) || this.asked.has(key)) continue;
      this.asked.add(key);
      loadPicture(this.storage, file).then((image) => {
        if (!image) return;
        this.asked.delete(key);
        this.onReady(page);
      }, (error) => console.error('A picture could not be shown', error));
    }
  }
}
