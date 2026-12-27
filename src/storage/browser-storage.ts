import { fold, type Storage, type TextRow } from './storage.ts';

interface Row { doc: string; change: Uint8Array }

let opened: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('notesparrow', 2);
    request.onupgradeneeded = (e) => {
      const db = request.result;
      if (e.oldVersion < 1) db.createObjectStore('changes', { autoIncrement: true }).createIndex('doc', 'doc');
      db.createObjectStore('files');
      db.createObjectStore('text', { keyPath: ['item', 'page', 'source'] }).createIndex('item', 'item');
    };
    request.onsuccess = () => {
      // Let a newer version in another tab update the database.
      request.result.onversionchange = () => {
        request.result.close();
        opened = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opened = null; // so that trying again can work
    throw error;
  });
  return opened;
}

/** Run one all-or-nothing piece of work, and wait until the browser has stored it. */
async function transact<T>(
  name: 'changes' | 'files' | 'text',
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => T,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode, { durability: 'strict' });
    const result = work(transaction.objectStore(name));
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const read = async <T>(name: 'files' | 'text', get: (store: IDBObjectStore) => IDBRequest): Promise<T> =>
  (await transact(name, 'readonly', get)).result as T;

async function file(id: string): Promise<Blob> {
  const blob = await read<Blob | undefined>('files', (store) => store.get(id));
  if (!blob) throw new Error('This file is missing from this device.');
  return blob;
}

/** The web version: the browser's own database. */
export const browserStorage: Storage = {
  async load(doc) {
    const { rows, keys } = await transact('changes', 'readonly', (store) => ({
      rows: store.index('doc').getAll(doc) as IDBRequest<Row[]>,
      keys: store.index('doc').getAllKeys(doc),
    }));
    return {
      changes: rows.result.map((row) => row.change),
      upTo: Number(keys.result.at(-1) ?? 0),
    };
  },
  async append(doc, change) {
    await transact('changes', 'readwrite', (store) => void store.add({ doc, change } satisfies Row));
  },
  async compact(doc, upTo, change) {
    await transact('changes', 'readwrite', (store) => {
      const old = store.index('doc').getAllKeys(doc);
      old.onsuccess = () => {
        for (const key of old.result) if (Number(key) <= upTo) store.delete(key);
        store.add({ doc, change } satisfies Row);
      };
    });
  },
  async remove(docs) {
    await transact('changes', 'readwrite', (store) => {
      for (const doc of docs) {
        const old = store.index('doc').getAllKeys(doc);
        old.onsuccess = () => old.result.forEach((key) => store.delete(key));
      }
    });
  },

  async addFile(blob, onProgress) {
    const bytes = await blob.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const id = [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
    await transact('files', 'readwrite', (store) => void store.put(new Blob([bytes]), id));
    onProgress?.(1);
    return id;
  },
  fileSize: async (id) => (await file(id)).size,
  readFile: async (id, start, end) => new Uint8Array(await (await file(id)).slice(start, end).arrayBuffer()),
  removeFile: async (id) => void (await transact('files', 'readwrite', (store) => void store.delete(id))),

  async setText(rows) {
    await transact('text', 'readwrite', (store) => {
      for (const row of rows) {
        if (row.text) store.put(row);
        else store.delete([row.item, row.page, row.source]);
      }
    });
  },
  getText: (item) => read<TextRow[]>('text', (store) => store.index('item').getAll(item)),
  async searchText(words, limit) {
    const found: TextRow[] = [];
    await transact('text', 'readonly', (store) => {
      const rows = store.openCursor();
      rows.onsuccess = () => {
        const row = rows.result?.value as TextRow | undefined;
        if (!row || found.length >= limit) return;
        const text = fold(row.text);
        if (words.every((word) => text.includes(word))) found.push(row);
        rows.result!.continue();
      };
    });
    return found;
  },
  async removeText(item) {
    await transact('text', 'readwrite', (store) => {
      const old = store.index('item').getAllKeys(item);
      old.onsuccess = () => old.result.forEach((key) => store.delete(key));
    });
  },
};
