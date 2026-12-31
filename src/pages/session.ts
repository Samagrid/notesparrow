import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Library } from '../library/library.ts';
import type { Storage } from '../storage/storage.ts';
import { History, USER } from './history.ts';
import { NoteDoc, type Page } from './note-doc.ts';
import { PageDoc, type InkChange } from './page-doc.ts';
import { REMOTE } from './saved-doc.ts';
import type { InkStroke } from '../ink/stroke.ts';

const INDEX_MS = 1500;

/** An open note or PDF: its page list, the pages that have been looked at, and undo. */
export class Session {
  readonly history = new History();
  /** Pages that are ready to use. */
  readonly pages = new Map<string, PageDoc>();
  /** Ink changed in another way than by drawing: by undo, or on another device. */
  onInk: (page: string, strokes: InkStroke[], remote: boolean) => void = () => {};
  /** Pictures on a page were added, moved or removed. */
  onPictures: (page: string) => void = () => {};
  /** Goes up whenever something other than ink changes, so React knows to look again. */
  version = 0;
  /** The pages in order. Kept until the list itself changes. */
  list: Page[];
  changed = false;

  readonly item: string;
  readonly note: NoteDoc;
  private readonly library: Library;
  private readonly storage: Storage;
  private readonly opening = new Map<string, Promise<PageDoc>>();
  private readonly listeners = new Set<() => void>();
  private readonly toIndex = new Set<string>();
  private indexTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(item: string, note: NoteDoc, library: Library, storage: Storage) {
    this.item = item;
    this.note = note;
    this.list = note.pages();
    this.library = library;
    this.storage = storage;
    this.history.track([note.records.made, note.records.edits]);
    this.history.onChange = () => this.tell();
    note.records.observe((e) => {
      this.list = note.pages();
      this.touch(e.transaction.origin);
      this.tell();
    });
  }

  static async open(item: string, library: Library, storage: Storage): Promise<Session> {
    return new Session(item, await NoteDoc.open(item, storage), library, storage);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private tell(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  private touch(origin: unknown): void {
    this.changed = true;
    // The device that made a change has noted when.
    if (origin !== REMOTE) this.library.touch(this.item);
  }

  page(id: string): Promise<PageDoc> {
    let page = this.opening.get(id);
    if (!page) {
      page = this.openPage(id);
      page.catch(() => this.opening.delete(id));
      this.opening.set(id, page);
    }
    return page;
  }

  private async openPage(id: string): Promise<PageDoc> {
    const page = await PageDoc.open(id, this.storage);
    this.history.track([page.ink, page.texts, page.pics], [ySyncPluginKey]);
    page.ink.observe((e) => {
      this.touch(e.transaction.origin);
      if (e.transaction.origin !== USER) this.onInk(id, page.strokes(), e.transaction.origin === REMOTE);
    });
    page.texts.observeDeep((events, { origin }) => {
      this.touch(origin);
      this.toIndex.add(id);
      clearTimeout(this.indexTimer);
      this.indexTimer = setTimeout(() => void this.index(), INDEX_MS);
      // Typing itself is shown by the text editor.
      if (events.some((e) => e.target === page.texts || e.target.parent === page.texts)) this.tell();
    });
    page.pics.observeDeep((_, { origin }) => {
      this.touch(origin);
      this.onPictures(id);
      this.tell();
    });
    this.pages.set(id, page);
    this.tell();
    return page;
  }

  changeInk(changes: { page: string; change: InkChange }[]): void {
    this.history.step(() => {
      for (const { page, change } of changes) this.pages.get(page)?.change(change);
    });
  }

  /** Let search find what was typed. */
  async index(): Promise<void> {
    clearTimeout(this.indexTimer);
    const ids = [...this.toIndex];
    this.toIndex.clear();
    if (!ids.length) return;
    await this.storage.setText(ids.map((page) => (
      { item: this.item, page, source: 'typed' as const, text: this.pages.get(page)!.typed() }
    ))).catch((error) => {
      console.error('Could not update search', error);
      ids.forEach((id) => this.toIndex.add(id));
    });
  }
}
