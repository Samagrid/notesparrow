import { DEFAULT_PAPER, NoteDoc, newPage, type PageInfo } from '../pages/note-doc.ts';
import { SavedDoc } from '../pages/saved-doc.ts';
import type { Storage } from '../storage/storage.ts';

export type NotebookColor = 'navy' | 'wing' | 'beak' | 'moss' | 'berry' | 'slate';
export const NOTEBOOK_COLORS: Record<NotebookColor, { name: string; fill: string }> = {
  navy: { name: 'Navy', fill: '#2c4a86' },
  wing: { name: 'Sky', fill: '#7fa0d6' },
  beak: { name: 'Amber', fill: '#e8a33d' },
  moss: { name: 'Moss', fill: '#5f8a5b' },
  berry: { name: 'Berry', fill: '#b0486b' },
  slate: { name: 'Slate', fill: '#76849a' },
};

interface ItemInfo {
  type: 'folder' | 'note' | 'pdf';
  name: string;
  /** The folder it is in. A folder without one is a notebook. */
  parent: string | null;
  created: number;
  changed: number;
  color?: NotebookColor;
  /** When it was moved to the trash. */
  trashed?: number;
  /** The PDF's file. */
  file?: string;
}
export type Item = ItemInfo & { id: string };

/** The page that existed before there were notebooks. */
const FIRST_PAGE = 'first-page';
const TOUCH_MS = 60_000;

/** Every notebook, folder, note and PDF, and which folder each is in. */
export class Library extends SavedDoc {
  private readonly map = this.doc.getMap<ItemInfo>('items');
  /** Kept until something changes, so React can compare it. */
  items: Item[] = [];

  static async open(storage: Storage): Promise<Library> {
    const library = new Library('library', storage);
    await library.load();
    if (!library.map.size) await library.firstRun();
    library.refresh();
    library.map.observe(() => library.refresh());
    return library;
  }

  private refresh(): void {
    this.items = [...this.map].map(([id, info]) => ({ ...info, id }));
  }

  subscribe = (tell: () => void): (() => void) => {
    this.map.observe(tell);
    return () => this.map.unobserve(tell);
  };

  private async firstRun(): Promise<void> {
    const old = await this.storage.load(FIRST_PAGE);
    const notebook = this.add({ type: 'folder', name: 'My notebook', parent: null, color: 'navy' });
    if (old.changes.length) await this.addNote(notebook, 'First page', [newPage(DEFAULT_PAPER, 'a4')], [FIRST_PAGE]);
  }

  get(id: string | null): Item | undefined {
    const info = id ? this.map.get(id) : undefined;
    return info && { ...info, id: id! };
  }

  /** What is directly inside a folder: folders by name, then the latest notes. */
  inside(parent: string | null): Item[] {
    return this.items.filter((i) => i.parent === parent && !i.trashed).sort(byKind);
  }

  notebooks(): Item[] {
    return this.inside(null).filter((i) => i.type === 'folder');
  }

  trash(): Item[] {
    return this.items.filter((i) => i.trashed).sort((a, b) => b.trashed! - a.trashed!);
  }

  /** The folders an item is in, from the notebook down. */
  path(id: string): Item[] {
    const path: Item[] = [];
    for (let at = this.get(id)?.parent; at; ) {
      const folder = this.get(at);
      if (!folder || path.some((f) => f.id === folder.id)) break;
      path.unshift(folder);
      at = folder.parent;
    }
    return path;
  }

  /** In the trash itself, or inside something that is. */
  isTrashed(id: string): boolean {
    return [...this.path(id), this.get(id)].some((i) => !i || i.trashed);
  }

  private under(id: string): Item[] {
    const children = this.items.filter((i) => i.parent === id && i.id !== id);
    return children.flatMap((c) => [c, ...this.under(c.id)]);
  }

  add(info: Pick<ItemInfo, 'type' | 'name' | 'parent' | 'color' | 'file'>, id: string = crypto.randomUUID()): string {
    const now = Date.now();
    // Yjs cannot store undefined.
    const known = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as typeof info;
    this.map.set(id, { ...known, created: now, changed: now });
    return id;
  }

  /** The pages are saved before the note is listed, so a listed note always has its pages. */
  async addNote(
    parent: string, name: string, pages: Omit<PageInfo, 'order'>[], ids?: string[], file?: string,
  ): Promise<string> {
    const id = crypto.randomUUID();
    const note = await NoteDoc.open(id, this.storage);
    note.insert(pages, undefined, ids);
    await note.settled();
    return this.add({ type: file ? 'pdf' : 'note', name, parent, file }, id);
  }

  update(id: string, change: Partial<Pick<ItemInfo, 'name' | 'color' | 'changed'>>): void {
    const info = this.map.get(id);
    if (info) this.map.set(id, { ...info, ...change });
  }

  /** Note that something was changed just now, without saving it for every stroke. */
  touch(id: string): void {
    const now = Date.now();
    if (now - (this.map.get(id)?.changed ?? now) > TOUCH_MS) this.update(id, { changed: now });
  }

  canMove(id: string, parent: string | null): boolean {
    if (parent === null) return this.get(id)?.type === 'folder';
    return parent !== id && this.get(parent)?.type === 'folder' && !this.path(parent).some((f) => f.id === id);
  }

  move(id: string, parent: string | null): void {
    const info = this.map.get(id);
    if (!info || !this.canMove(id, parent)) return;
    this.map.set(id, { ...info, parent, ...(parent === null && !info.color && { color: 'slate' as const }) });
  }

  toTrash(id: string): void {
    const info = this.map.get(id);
    if (info) this.map.set(id, { ...info, trashed: Date.now() });
  }

  restore(id: string): void {
    const info = this.map.get(id);
    if (!info) return;
    const { trashed: _, ...kept } = info;
    // Its folder may be gone, so use the first notebook then.
    const lost = info.parent && (!this.map.has(info.parent) || this.isTrashed(info.parent));
    const parent = lost ? this.notebooks()[0]?.id ?? null : info.parent;
    this.map.set(id, { ...kept, parent });
    if (parent === null && info.type !== 'folder') {
      const notebook = this.add({ type: 'folder', name: 'My notebook', parent: null, color: 'navy' });
      this.map.set(id, { ...kept, parent: notebook });
    }
  }

  /** Delete for good, with everything inside. */
  async destroy(id: string): Promise<void> {
    const item = this.get(id);
    if (!item) return;
    const gone = [item, ...this.under(id)];
    const docs: string[] = [];
    for (const i of gone) {
      if (i.type === 'folder') continue;
      const note = await NoteDoc.open(i.id, this.storage);
      docs.push(NoteDoc.key(i.id), ...note.list.keys());
    }
    // Take them off the list first. If this is cut short, only unused space is left behind.
    this.doc.transact(() => gone.forEach((i) => this.map.delete(i.id)));
    await this.settled();
    await this.storage.remove(docs);
    for (const i of gone) await this.storage.removeText(i.id);
    const files = new Set(gone.map((i) => i.file).filter((f) => f !== undefined));
    for (const i of this.map.values()) if (i.file) files.delete(i.file);
    for (const file of files) await this.storage.removeFile(file);
  }
}

const byKind = (a: Item, b: Item) =>
  Number(b.type === 'folder') - Number(a.type === 'folder') ||
  (a.type === 'folder' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.changed - a.changed);
