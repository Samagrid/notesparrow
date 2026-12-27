import { invoke } from '@tauri-apps/api/core';
import { toBase64 } from './base64.ts';
import { pieces } from './pieces.ts';
import { fold, type Saved, type Storage, type TextRow } from './storage.ts';

const PIECE = 512 * 1024;

/** Windows and Android: a SQLite database and a folder of files, in src-tauri/src/store.rs. */
export const appStorage: Storage = {
  async load(doc) {
    return unpack(await invoke<ArrayBuffer>('load_doc', { doc }));
  },
  async append(doc, change) {
    await invoke('append_change', { doc, change: toBase64(change) });
  },
  async compact(doc, upTo, change) {
    await invoke('compact_doc', { doc, upTo, change: toBase64(change) });
  },
  async remove(docs) {
    await invoke('remove_docs', { docs });
  },

  async addFile(file, onProgress) {
    const upload = crypto.randomUUID();
    let sent = 0;
    // Read once from start to end: Android opens the file anew for every slice of it.
    for await (const piece of pieces(file.stream(), PIECE)) {
      await invoke('add_file_piece', { upload, piece: toBase64(piece) });
      sent += piece.length;
      onProgress?.(sent / file.size);
    }
    return invoke<string>('finish_file', { upload });
  },
  fileSize: (id) => invoke<number>('file_size', { id }),
  async readFile(id, start, end) {
    return new Uint8Array(await invoke<ArrayBuffer>('read_file', { id, start, end }));
  },
  removeFile: (id) => invoke('remove_file', { id }),

  setText: (rows) => invoke('set_text', { rows: rows.map((r) => ({ ...r, folded: fold(r.text) })) }),
  getText: (item) => invoke<TextRow[]>('get_text', { item }),
  searchText: (words, limit) => invoke<TextRow[]>('search_text', { words, limit }),
  removeText: (item) => invoke('remove_text', { item }),
};

/** The last change's number, then each change as its length and its bytes. */
function unpack(buffer: ArrayBuffer): Saved {
  const view = new DataView(buffer);
  const changes: Uint8Array[] = [];
  for (let at = 8; at < buffer.byteLength; ) {
    const length = view.getUint32(at);
    changes.push(new Uint8Array(buffer, at + 4, length));
    at += 4 + length;
  }
  return { upTo: Number(view.getBigUint64(0)), changes };
}
