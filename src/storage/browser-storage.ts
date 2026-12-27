import { sha256 } from './hash.ts';
import { fold, type Change, type Storage, type TextRow } from './storage.ts';

let opened: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('notesparrow', 3);
    request.onupgradeneeded = (e) => {
      const db = request.result;
      if (e.oldVersion < 1) db.createObjectStore('changes', { autoIncrement: true }).createIndex('doc', 'doc');
      if (e.oldVersion < 2) {
        db.createObjectStore('files');
        db.createObjectStore('text', { keyPath: ['item', 'page', 'source'] }).createIndex('item', 'item');
      }
      db.createObjectStore('sending', { autoIncrement: true });
      db.createObjectStore('sync');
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

type Name = 'changes' | 'files' | 'text' | 'sending' | 'sync';

/** Run one all-or-nothing piece of work, and wait until the browser has stored it. */
async function transact<T>(
  names: Name | Name[],
  mode: IDBTransactionMode,
  work: (...stores: IDBObjectStore[]) => T,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(names, mode, { durability: 'strict' });
    const result = work(...[names].flat().map((name) => transaction.objectStore(name)));
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const read = async <T>(name: Name, get: (store: IDBObjectStore) => IDBRequest): Promise<T> =>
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
      rows: store.index('doc').getAll(doc) as IDBRequest<Change[]>,
      keys: store.index('doc').getAllKeys(doc),
    }));
    return {
      changes: rows.result.map((row) => row.change),
      upTo: Number(keys.result.at(-1) ?? 0),
    };
  },
  async append(doc, change) {
    await transact(['changes', 'sending', 'sync'], 'readwrite', (changes, sending, sync) => {
      changes!.add({ doc, change } satisfies Change);
      const on = sync!.count();
      on.onsuccess = () => { if (on.result) sending!.add({ doc, change } satisfies Change); };
    });
  },
  async compact(doc, upTo, change) {
    await transact('changes', 'readwrite', (store) => {
      const old = store.index('doc').getAllKeys(doc);
      old.onsuccess = () => {
        for (const key of old.result) if (Number(key) <= upTo) store.delete(key);
        store.add({ doc, change } satisfies Change);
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
    const bytes = await new Response(blob.stream()).arrayBuffer();
    const id = await sha256(bytes);
    await transact('files', 'readwrite', (store) => void store!.put(new Blob([bytes]), id));
    onProgress?.(1);
    return id;
  },
  hasFile: async (id) => (await read<number>('files', (store) => store.count(id))) > 0,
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

  syncState: async () => (await read<string | undefined>('sync', (store) => store.get('state'))) ?? null,
  async beginSync(state) {
    await transact(['changes', 'sending', 'sync'], 'readwrite', (changes, sending, sync) => {
      sending!.clear();
      sync!.put(state, 'state');
      const rows = changes!.openCursor();
      rows.onsuccess = () => {
        if (!rows.result) return;
        sending!.add(rows.result.value);
        rows.result.continue();
      };
    });
  },
  async saveSync(state, sentUpTo = 0) {
    await transact(['sending', 'sync'], 'readwrite', (sending, sync) => {
      sync!.put(state, 'state');
      if (sentUpTo) sending!.delete(IDBKeyRange.upperBound(sentUpTo));
    });
  },
  async endSync() {
    await transact(['sending', 'sync'], 'readwrite', (sending, sync) => {
      sending!.clear();
      sync!.clear();
    });
  },
  async toSend(limit) {
    const found = { changes: [] as Change[], upTo: 0 };
    let size = 0;
    await transact('sending', 'readonly', (store) => {
      const rows = store.openCursor();
      rows.onsuccess = () => {
        if (!rows.result || size >= limit) return;
        const row = rows.result.value as Change;
        found.changes.push(row);
        found.upTo = Number(rows.result.key);
        size += row.change.length;
        rows.result.continue();
      };
    });
    return found;
  },
  async docsToSend() {
    const docs = new Set<string>();
    await transact('sending', 'readonly', (store) => {
      const rows = store.openCursor();
      rows.onsuccess = () => {
        if (!rows.result) return;
        docs.add((rows.result.value as Change).doc);
        rows.result.continue();
      };
    });
    return [...docs];
  },
  async receive(rows, state) {
    await transact(['changes', 'sync'], 'readwrite', (changes, sync) => {
      for (const { doc, change } of rows) changes!.add({ doc, change } satisfies Change);
      sync!.put(state, 'state');
    });
  },
};
