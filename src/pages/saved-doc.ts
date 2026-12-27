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

/** Marks changes that came from another device, or from another tab. They are saved already. */
export const REMOTE = Symbol('remote');

/** Called whenever a change made here has been saved, with the document's name. */
export const onSaved = new Set<(id: string) => void>();

const open = new WeakMap<Storage, Map<string, Set<WeakRef<SavedDoc>>>>();

export const isOpen = (storage: Storage, id: string) => [...open.get(storage)?.get(id) ?? []].some((ref) => ref.deref());

/** Show a change from elsewhere in the documents that are open. */
export function showRemote(storage: Storage, id: string, changes: Uint8Array[]): void {
  const refs = open.get(storage)?.get(id);
  for (const ref of refs ?? []) {
    const saved = ref.deref();
    if (!saved) refs!.delete(ref);
    else saved.doc.transact(() => changes.forEach((c) => Y.applyUpdate(saved.doc, c, REMOTE)), REMOTE);
  }
}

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
    // Listed before reading, so nothing that arrives in between is missed.
    const all = open.get(storage) ?? new Map<string, Set<WeakRef<SavedDoc>>>();
    open.set(storage, all.set(id, (all.get(id) ?? new Set()).add(new WeakRef(this))));
    const saved = await storage.load(id);
    doc.transact(() => {
      for (const change of saved.changes) Y.applyUpdate(doc, change);
    });
    if (saved.changes.length > COMPACT_AFTER) {
      // Only saves space and time, so the document can open without it.
      await storage.compact(id, saved.upTo, Y.encodeStateAsUpdate(doc)).catch(console.warn);
    }
    doc.on('update', (change: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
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
        onSaved.forEach((tell) => tell(this.id));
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
