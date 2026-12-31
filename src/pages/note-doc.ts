import type { Storage } from '../storage/storage.ts';
import { USER } from './history.ts';
import { PAGE_SIZES, type PageSize, type Paper } from './paper.ts';
import { Records } from './records.ts';
import { SavedDoc } from './saved-doc.ts';

export interface PageInfo {
  /** Pages are shown from the lowest to the highest. */
  order: number;
  w: number;
  h: number;
  paper: Paper;
  /** The PDF page behind this one, counted from 1. */
  pdf?: number;
  /** Deleted. It stays listed, so that writing on it elsewhere can bring it back. */
  removed?: boolean;
}
export type Page = PageInfo & { id: string };

export const DEFAULT_PAPER: Paper = { style: 'ruled', color: 'white', gap: 'medium' };

/** The list of pages in a note or PDF. What is on them is in a PageDoc each. */
export class NoteDoc extends SavedDoc {
  readonly records = new Records<PageInfo>(this.doc.getMap('pages'), this.doc.getMap('page-edits'));

  static async open(item: string, storage: Storage): Promise<NoteDoc> {
    const note = new NoteDoc(NoteDoc.key(item), storage);
    await note.load();
    return note;
  }

  static key = (item: string) => `note:${item}`;

  pages(): Page[] {
    return [...this.records.all()].filter(([, page]) => !page.removed).map(([id, page]) => ({ ...page, id }))
      .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  }

  /** Put pages in after the given one, or at the end. Returns their ids. */
  insert(pages: Omit<PageInfo, 'order'>[], after?: string, ids = pages.map(() => crypto.randomUUID() as string)): string[] {
    const all = this.pages();
    const at = after === undefined ? all.length - 1 : all.findIndex((p) => p.id === after);
    const from = all[at]?.order ?? 0;
    const step = all[at + 1] ? (all[at + 1]!.order - from) / (pages.length + 1) : 1;
    this.doc.transact(() => {
      pages.forEach((page, i) => this.records.add(ids[i]!, { ...page, order: from + step * (i + 1) }));
    }, USER);
    return ids;
  }

  remove(id: string): void {
    this.set([id], { removed: true });
  }

  /** Bring back a deleted page that has been written on since. */
  revive(id: string): void {
    this.records.set(id, { removed: undefined });
  }

  /** Move a page up (-1) or down (1). */
  move(id: string, by: -1 | 1): void {
    const all = this.pages();
    const at = all.findIndex((p) => p.id === id);
    const other = all[at + by];
    if (at < 0 || !other) return;
    const beyond = all[at + 2 * by]?.order ?? other.order + by * 2;
    this.set([id], { order: (other.order + beyond) / 2 });
  }

  set(ids: string[], change: Partial<PageInfo>): void {
    this.doc.transact(() => {
      for (const id of ids) this.records.set(id, change);
    }, USER);
  }
}

export const newPage = (paper: Paper, size: PageSize): Omit<PageInfo, 'order'> => {
  const { w, h } = PAGE_SIZES[size];
  return { w, h, paper };
};
