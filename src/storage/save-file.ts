import { invoke, isTauri } from '@tauri-apps/api/core';
import { toBase64 } from './base64.ts';
import type { Storage } from './storage.ts';

const PIECE = 512 * 1024;

/** A new file: `bytes`, or a stored file with `bytes` added at its end. */
export interface Made {
  original?: string;
  bytes: Uint8Array;
}

/** Where a file ended up, when the user did not choose it. */
export interface Saved {
  name: string;
  folder: string;
}

/** Writes a file to the place that was chosen for it. */
export type Save = (made: Made) => Promise<Saved | null>;

/**
 * Ask where to save a file, before it is made. Null when the user decides not to.
 * Android does not ask. See src-tauri/src/save.rs for the reasons.
 */
export async function choosePlace(name: string, storage: Storage): Promise<Save | null> {
  if (!isTauri()) {
    return async ({ original, bytes }) => {
      const parts = original ? [await storage.readFile(original, 0, await storage.fileSize(original)), bytes] : [bytes];
      const url = URL.createObjectURL(new Blob(parts as Uint8Array<ArrayBuffer>[], { type: 'application/pdf' }));
      const link = document.createElement('a');
      Object.assign(link, { href: url, download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return null;
    };
  }
  const place = await invoke<number | null>('choose_place', { name });
  if (place === null) return null;
  return async ({ original, bytes }) => {
    const draft = crypto.randomUUID();
    for (let at = 0; at < bytes.length; at += PIECE) {
      await invoke('add_file_piece', { upload: draft, piece: toBase64(bytes.subarray(at, at + PIECE)) });
    }
    return invoke<Saved | null>('save_draft', { place, original, draft });
  };
}
