import { invoke, isTauri } from '@tauri-apps/api/core';
import { toBase64 } from './base64.ts';

const PIECE = 512 * 1024;

/** Give the user a file. Returns false when they decide not to save it. */
export async function saveFile(name: string, bytes: Uint8Array): Promise<boolean> {
  if (!isTauri()) {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
    const link = document.createElement('a');
    Object.assign(link, { href: url, download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  }
  const id = await invoke<number | null>('choose_save_file', { name });
  if (id === null) return false;
  try {
    for (let at = 0; at < bytes.length; at += PIECE) {
      await invoke('write_save_file', { id, piece: toBase64(bytes.subarray(at, at + PIECE)) });
    }
  } finally {
    await invoke('close_save_file', { id });
  }
  return true;
}
