import type { Item, Library } from '../library/library.ts';
import { NoteDoc } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { quiet } from '../pdf/quiet.ts';
import type { Storage } from '../storage/storage.ts';
import { picturesOn } from './pictures.ts';
import { coveredItems, drawPage, saveCover } from './thumbs.ts';

const WIDTH = 480;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const waiting = new Set<string>();
let working = false;

/** Make new pictures for notes that changed on another device, a little at a time. */
export async function redrawCovers(library: Library, storage: Storage, items: string[]): Promise<void> {
  items.forEach((id) => waiting.add(id));
  if (working) return;
  working = true;
  try {
    for (const id of waiting) {
      while (quiet.needed()) await wait(300);
      waiting.delete(id);
      const item = library.get(id);
      if (item && item.type !== 'folder') await draw(item, storage).catch((error) => console.warn('No cover for this note', error));
      await wait(0);
    }
  } finally {
    working = false;
  }
}

/** Notes without a picture, for example because the app was closed while it was making them. */
export async function missingCovers(library: Library): Promise<string[]> {
  const have = await coveredItems();
  return library.items.filter((i) => i.type !== 'folder' && !have.has(i.id)).map((i) => i.id);
}

async function draw(item: Item, storage: Storage): Promise<void> {
  const [first] = (await NoteDoc.open(item.id, storage)).pages();
  if (!first) return;
  const page = await PageDoc.open(first.id, storage);
  const canvas = document.createElement('canvas');
  const images = await picturesOn(page, storage);
  if (!first.pdf) drawPage(canvas, first, page, WIDTH, undefined, images);
  else {
    if (!item.file || !await storage.hasFile(item.file)) return;
    const { openStored } = await import('../pdf/open.ts');
    const pdf = await openStored(item.file, storage);
    try {
      const sheet = await pdf.getPage(first.pdf);
      const viewport = sheet.getViewport({ scale: WIDTH / sheet.getViewport({ scale: 1 }).width });
      const behind = document.createElement('canvas');
      behind.width = WIDTH;
      behind.height = Math.ceil(viewport.height);
      await sheet.render({ canvas: behind, viewport }).promise;
      drawPage(canvas, first, page, WIDTH, behind, images);
    } finally {
      void pdf.loadingTask.destroy();
    }
  }
  await saveCover(item.id, canvas);
}
