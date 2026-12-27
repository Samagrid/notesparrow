import * as Y from 'yjs';
import type { Storage } from '../storage/storage.ts';

/** Join the saved changes into one when there are more than this. */
const COMPACT_AFTER = 300;
const RETRY_MS = 3000;

/** The documents that could not be saved, so the app can say so. */
export const unsaved = {
  docs: new Set<string>(),
  listeners: new Set<() => void>(),
  mark(id: string, failed: boolean): void {
    if (failed === this.docs.has(id)) return;
    if (failed) this.docs.add(id);
    else this.docs.delete(id);
    this.listeners.forEach((tell) => tell());
  },
};

/** A Yjs document that saves every change as soon as it is made. */
export class SavedDoc {
  readonly doc = new Y.Doc();
  protected readonly id: string;
  protected readonly storage: Storage;
  private waiting: Uint8Array[] = [];
  private saving: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;

  protected constructor(id: string, storage: Storage) {
    this.id = id;
    this.storage = storage;
  }

  protected async load(): Promise<void> {
    const { doc, id, storage } = this;
    const saved = await storage.load(id);
    doc.transact(() => {
      for (const change of saved.changes) Y.applyUpdate(doc, change);
    });
    if (saved.changes.length > COMPACT_AFTER) {
      // Only saves space and time, so the document can open without it.
      await storage.compact(id, saved.upTo, Y.encodeStateAsUpdate(doc)).catch(console.warn);
    }
    doc.on('update', (change: Uint8Array) => {
      this.waiting.push(change);
      this.start();
    });
  }

  private start(): void {
    this.saving ??= this.save().then((ok) => {
      this.saving = null;
      if (ok && this.waiting.length) this.start();
    });
  }

  /** Resolves when nothing is waiting, or when saving has failed and will be tried again. */
  async settled(): Promise<void> {
    while (this.saving) await this.saving;
  }

  /** Save whatever is waiting, one change at a time. Failed changes are kept and tried again. */
  private async save(): Promise<boolean> {
    clearTimeout(this.retry);
    while (this.waiting.length) {
      const batch = this.waiting;
      this.waiting = [];
      try {
        await this.storage.append(this.id, batch.length > 1 ? Y.mergeUpdates(batch) : batch[0]!);
        unsaved.mark(this.id, false);
      } catch (error) {
        console.error('Could not save', error);
        this.waiting = [...batch, ...this.waiting];
        unsaved.mark(this.id, true);
        this.retry = setTimeout(() => this.start(), RETRY_MS);
        return false;
      }
    }
    return true;
  }
}
