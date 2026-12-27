import {
  getDocument, GlobalWorkerOptions, PDFDataRangeTransport, type PDFDocumentProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import rendererUrl from 'pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Storage } from '../storage/storage.ts';

// Reading and drawing each have a thread of their own, so neither holds up the pen.
GlobalWorkerOptions.workerSrc = workerUrl;
GlobalWorkerOptions.rendererSrc = rendererUrl;

export type Pdf = PDFDocumentProxy;
/** PDFs count 72 units to an inch, and pages here count 96. */
export const UNIT = 96 / 72;

type Read = (start: number, end: number) => Promise<Uint8Array>;

/** Fetches only the parts of the file that are needed, so a big PDF opens quickly. */
class Parts extends PDFDataRangeTransport {
  private readonly read: Read;
  constructor(size: number, read: Read) {
    super(size, null);
    this.read = read;
  }

  override requestDataRange(begin: number, end: number): void {
    this.read(begin, end).then((bytes) => this.onDataRange(begin, bytes), (error) => {
      console.error('Could not read the PDF file', error);
      this.onDataRange(begin, null);
    });
  }
}

const files = (dir: string) => new URL(`/pdfjs/${dir}/`, location.href).href;

function open(size: number, read: Read): Promise<Pdf> {
  return getDocument({
    range: new Parts(size, read),
    rangeChunkSize: 256 * 1024,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: files('cmaps'),
    standardFontDataUrl: files('standard_fonts'),
    wasmUrl: files('wasm'),
    iccUrl: files('iccs'),
  }).promise;
}

/** Open a PDF that is not in the app yet. */
export async function openFile(file: File): Promise<Pdf> {
  try {
    return await open(file.size, async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()));
  } catch (error) {
    const kind = (error as Error).name;
    if (kind === 'PasswordException') {
      throw new Error(`“${file.name}” is locked with a password. Save a copy without the password in the app that made it, then add that.`);
    }
    if (kind === 'InvalidPDFException') throw new Error(`“${file.name}” is not a PDF, or it is damaged.`);
    throw error;
  }
}

export async function openStored(id: string, storage: Storage): Promise<Pdf> {
  return open(await storage.fileSize(id), (start, end) => storage.readFile(id, start, end));
}
