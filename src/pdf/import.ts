import type { Library } from '../library/library.ts';
import { DEFAULT_PAPER, NoteDoc, type PageInfo } from '../pages/note-doc.ts';
import type { Storage, TextRow } from '../storage/storage.ts';
import { saveCover } from '../ui/thumbs.ts';
import { openStored, UNIT, whyNot, type Pdf } from './open.ts';
import { quiet } from './quiet.ts';
import { joinRuns } from './words.ts';

const READ = 'notesparrow.read-pdfs';
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Copy a PDF into the app and list it in a folder. `onProgress` gets a fraction. */
export async function importPdf(
  library: Library, storage: Storage, file: File, parent: string, onProgress: (done: number) => void,
): Promise<string> {
  // Copied first: Android is slow to reach into the middle of a file that is still outside the app.
  const id = await storage.addFile(file, (done) => onProgress(done * 0.8));
  let pdf: Pdf | undefined;
  try {
    pdf = await openStored(id, storage);
    const pages: Omit<PageInfo, 'order'>[] = [];
    for (let no = 1; no <= pdf.numPages; no++) {
      const { width, height } = (await pdf.getPage(no)).getViewport({ scale: UNIT });
      pages.push({ w: width, h: height, paper: DEFAULT_PAPER, pdf: no });
      if (no % 20 === 0) onProgress(0.8 + no / pdf.numPages * 0.2);
    }
    const item = await library.addNote(parent, file.name.replace(/\.pdf$/i, ''), pages, undefined, id);
    await cover(pdf, item).catch((error) => console.warn('No cover for this PDF', error));
    return item;
  } catch (error) {
    if (!library.items.some((i) => i.file === id)) await storage.removeFile(id);
    throw whyNot(error, file.name);
  } finally {
    void pdf?.loadingTask.destroy();
  }
}

async function cover(pdf: Pdf, item: string): Promise<void> {
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 480 / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  await saveCover(item, canvas);
}

// ------------------------------------------------------------ words for search

const known = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(READ) ?? '[]');
  } catch {
    return [];
  }
};

let reading = false;

/** Read the words of every PDF that has not been read on this device, a little at a time. */
export async function readPdfs(library: Library, storage: Storage): Promise<void> {
  if (reading) return;
  reading = true;
  const failed = new Set<string>();
  try {
    for (;;) {
      const done = known();
      const item = library.items.find((i) => i.type === 'pdf' && i.file && !done.includes(i.id) && !failed.has(i.id));
      if (!item) return;
      if (!await storage.hasFile(item.file!)) {
        failed.add(item.id); // still on its way from another device
        continue;
      }
      try {
        await readOne(item.id, item.file!, library, storage);
        const listed = new Set(library.items.map((i) => i.id));
        localStorage.setItem(READ, JSON.stringify([...known().filter((id) => listed.has(id)), item.id]));
      } catch (error) {
        console.error(`Could not read the words in “${item.name}”`, error);
        failed.add(item.id);
      }
    }
  } finally {
    reading = false;
  }
}

async function readOne(item: string, file: string, library: Library, storage: Storage): Promise<void> {
  const pages = (await NoteDoc.open(item, storage)).pages();
  const pdf = await openStored(file, storage);
  try {
    let rows: TextRow[] = [];
    for (const { id, pdf: no } of pages) {
      if (!no) continue;
      while (quiet.needed()) await wait(300);
      if (!library.get(item)) return;
      const page = await pdf.getPage(no);
      const { text } = joinRuns((await page.getTextContent()).items);
      page.cleanup();
      if (text.trim()) rows.push({ item, page: id, source: 'pdf', text });
      if (rows.length >= 20) {
        await storage.setText(rows);
        rows = [];
      }
      await wait(0);
    }
    if (rows.length) await storage.setText(rows);
  } finally {
    void pdf.loadingTask.destroy();
  }
}
