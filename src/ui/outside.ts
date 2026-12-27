import { invoke, isTauri } from '@tauri-apps/api/core';

/** Open a website or an email address outside the app. */
export async function openOutside(address: string): Promise<void> {
  const { href, protocol } = new URL(address);
  if (!['https:', 'http:', 'mailto:'].includes(protocol)) throw new Error('This link cannot be opened.');
  if (isTauri()) await invoke('open_link', { address: href });
  else window.open(href, '_blank', 'noopener');
}

/** What someone typed as an address, made complete, or null if it cannot be one. */
export function webAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^[^@:/]+@[^@:/]+\.[^@:/]+$/.test(text)) return `mailto:${text}`;
  try {
    const url = new URL(/^(https?:\/\/|mailto:)/i.test(text) ? text : `https://${text}`);
    return url.protocol === 'mailto:' || url.hostname.includes('.') || url.hostname === 'localhost' ? url.href : null;
  } catch {
    return null;
  }
}
