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
  addFile(file: Source, onProgress?: (done: number) => void): Promise<string>;
  hasFile(id: string): Promise<boolean>;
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

  /**
   * How far syncing has got, or null while it is off. While it is on, every change made here is
   * also put in a list of changes to send, in the same step that saves it.
   */
  syncState(): Promise<string | null>;
  /** Turn syncing on, and list everything on this device to be sent. */
  beginSync(state: string): Promise<void>;
  /** Keep the new state, and take what has arrived off the list. */
  saveSync(state: string, sentUpTo?: number): Promise<void>;
  endSync(): Promise<void>;
  /** The oldest changes to send, up to about this many bytes. */
  toSend(limit: number): Promise<{ changes: Change[]; upTo: number }>;
  /** The documents with changes to send. */
  docsToSend(): Promise<string[]>;
  /** Save changes from other devices together with the new state. They are not sent again. */
  receive(changes: Change[], state: string): Promise<void>;
}

/** What addFile needs of a file. A Blob is one. */
export interface Source {
  size: number;
  stream(): ReadableStream<Uint8Array>;
}

export interface Change { doc: string; change: Uint8Array }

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
