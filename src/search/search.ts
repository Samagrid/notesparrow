import type { Item, Library } from '../library/library.ts';
import { NoteDoc } from '../pages/note-doc.ts';
import { fold, searchWords, type Storage, type TextRow } from '../storage/storage.ts';

export interface Snippet { before: string; match: string; after: string }
export interface Hit extends Snippet {
  item: Item;
  page: string;
  number: number;
  source: TextRow['source'];
}

const AROUND = 50;

/** The first place the word appears, with a few words on each side. */
export function snippet(text: string, word: string): Snippet {
  const flat = text.replace(/\s+/g, ' ');
  // Folding can change a text's length, so only use the position when it still fits.
  const folded = fold(flat);
  const at = folded.length === flat.length ? folded.indexOf(word) : -1;
  if (at < 0) return { before: flat.slice(0, AROUND * 2), match: '', after: '' };
  const from = at > AROUND ? flat.indexOf(' ', at - AROUND) + 1 : 0;
  const to = at + word.length + AROUND;
  return {
    before: (from > 0 ? '… ' : '') + flat.slice(Math.min(from, at), at),
    match: flat.slice(at, at + word.length),
    after: flat.slice(at + word.length, to) + (to < flat.length ? ' …' : ''),
  };
}

/** Pages in any note or PDF that contain every word. */
export async function searchPages(library: Library, storage: Storage, query: string): Promise<Hit[]> {
  const words = searchWords(query);
  if (!words.length) return [];
  const rows = await storage.searchText(words, 200);
  const numbers = new Map<string, string[]>();
  const hits: Hit[] = [];
  for (const row of rows) {
    const item = library.get(row.item);
    if (!item || library.isTrashed(row.item)) continue;
    if (!numbers.has(row.item)) numbers.set(row.item, (await NoteDoc.open(row.item, storage)).pages().map((p) => p.id));
    const number = numbers.get(row.item)!.indexOf(row.page) + 1;
    if (!number) continue; // the page has been deleted
    hits.push({ item, page: row.page, number, source: row.source, ...snippet(row.text, words[0]!) });
  }
  return hits.sort((a, b) => a.item.name.localeCompare(b.item.name) || a.number - b.number);
}
