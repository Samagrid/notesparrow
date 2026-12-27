/**
 * Where notes are kept on this device. Each document is a list of changes. Changes are only ever
 * added, so an interrupted save cannot damage what is already there, and changes from several
 * devices can be merged.
 */
export interface Storage {
  load(doc: string): Promise<Saved>;
  /** Resolves once the change is safely stored. */
  append(doc: string, change: Uint8Array): Promise<void>;
  /** Replace every change up to and including `upTo` with one that has the same result. */
  compact(doc: string, upTo: number, change: Uint8Array): Promise<void>;
  /** Delete these documents for good. */
  remove(docs: string[]): Promise<void>;

  /** Keep a file, such as a PDF, and return its id: the SHA-256 of what is in it. */
  addFile(file: Blob, onProgress?: (done: number) => void): Promise<string>;
  fileSize(id: string): Promise<number>;
  readFile(id: string, start: number, end: number): Promise<Uint8Array>;
  removeFile(id: string): Promise<void>;

  /** Set the text that search can find on a page. Empty text removes it. */
  setText(rows: TextRow[]): Promise<void>;
  /** Everything known about one note or PDF, in no particular order. */
  getText(item: string): Promise<TextRow[]>;
  /** Pages containing every one of these words. */
  searchText(words: string[], limit: number): Promise<TextRow[]>;
  removeText(item: string): Promise<void>;
}

export interface Saved {
  changes: Uint8Array[];
  /** The number of the last change, or 0 when there are none. */
  upTo: number;
}

export interface TextRow {
  item: string;
  page: string;
  /** The PDF's own words, or words typed in the app. */
  source: 'pdf' | 'typed';
  text: string;
}

/** Text in the form used for matching, so that case and look-alike letters do not matter. */
export const fold = (text: string) => text.normalize('NFKC').toLowerCase();
export const searchWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);
