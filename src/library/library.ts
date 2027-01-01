import { DEFAULT_PAPER, NoteDoc, newPage, type PageInfo } from '../pages/note-doc.ts';
import { Records } from '../pages/records.ts';
import { REMOTE, SavedDoc } from '../pages/saved-doc.ts';
import type { Storage } from '../storage/storage.ts';

export type NotebookColor = 'navy' | 'wing' | 'beak' | 'moss' | 'berry' | 'slate';
export const NOTEBOOK_COLORS: Record<NotebookColor, { name: string; fill: string }> = {
  navy: { name: 'Blue', fill: '#3554c8' },
  wing: { name: 'Sky', fill: '#5f97dc' },
  beak: { name: 'Amber', fill: '#eba338' },
  moss: { name: 'Moss', fill: '#5f8a5b' },
  berry: { name: 'Berry', fill: '#b0486b' },
  slate: { name: 'Slate', fill: '#6d7a92' },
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
/** Where notes go when their folder was deleted on another device. The same id on every device. */
const RECOVERED = 'recovered';

/** Every notebook, folder, note and PDF, and which folder each is in. */
export class Library extends SavedDoc {
  private readonly map = new Records<ItemInfo>(this.doc.getMap('items'), this.doc.getMap('item-edits'));
  /** The files of pictures, as note/file. They stay listed after a note is gone, when they no longer count. */
  private readonly pictures = this.doc.getMap<number>('pictures');
  /** Folders that were deleted for good. */
  private readonly deleted = this.doc.getMap<number>('deleted-folders');
  /** Deleted for good on another device, but still taking up space on this one. */
  private leftovers: Item[] = [];
  /** Kept until something changes, so React can compare it. */
  items: Item[] = [];

  static async open(storage: Storage): Promise<Library> {
    const library = new Library('library', storage);
    await library.load();
    if (!library.map.made.size) await library.firstRun();
    library.refresh();
    library.map.observe(() => library.refresh());
    library.map.made.observe((e) => {
      if (e.transaction.origin !== REMOTE) return;
      e.changes.keys.forEach(({ action, oldValue }, id) => {
        if (action === 'delete') library.leftovers.push({ ...oldValue as ItemInfo, id });
      });
    });
    return library;
  }

  private refresh(): void {
    this.items = [...this.map.all()].map(([id, info]) => ({ ...info, id }));
  }

  subscribe = (tell: () => void): (() => void) => this.map.observe(tell);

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

  /** How many notes and PDFs are in a folder, at any depth. */
  count(id: string): number {
    let n = 0;
    for (const i of this.inside(id)) n += i.type === 'folder' ? this.count(i.id) : 1;
    return n;
  }

  /** Notes and PDFs, the latest first. */
  recent(): Item[] {
    return this.items.filter((i) => i.type !== 'folder' && !this.isTrashed(i.id)).sort((a, b) => b.changed - a.changed);
  }

  /** In the trash itself, or inside something that is. */
  isTrashed(id: string): boolean {
    return [...this.path(id), this.get(id)].some((i) => !i || i.trashed);
  }

  private under(id: string): Item[] {
    const children = this.items.filter((i) => i.parent === id && i.id !== id);
    return children.flatMap((c) => [c, ...this.under(c.id)]);
  }

  /** Note that a picture in this note uses a file, so that it is kept and sent to other devices. */
  addPictureFile(item: string, file: string): void {
    if (!this.pictures.has(`${item}/${file}`)) this.pictures.set(`${item}/${file}`, 1);
  }

  /** Every file in use, and the notes and PDFs that need it. */
  files(): Map<string, { picture: boolean; items: Item[] }> {
    const files = new Map<string, { picture: boolean; items: Item[] }>();
    for (const item of this.items) if (item.file) files.set(item.file, { picture: false, items: [...(files.get(item.file)?.items ?? []), item] });
    for (const key of this.pictures.keys()) {
      const [id, file] = key.split('/') as [string, string];
      const item = this.get(id);
      if (!item) continue;
      const now = files.get(file) ?? { picture: true, items: [] };
      now.items.push(item);
      files.set(file, now);
    }
    return files;
  }

  add(info: Pick<ItemInfo, 'type' | 'name' | 'parent' | 'color' | 'file'>, id: string = crypto.randomUUID()): string {
    const now = Date.now();
    // Yjs cannot store undefined.
    const known = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as typeof info;
    this.map.add(id, { ...known, created: now, changed: now });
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
    this.map.set(id, change);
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
    this.map.set(id, { parent, ...(parent === null && !info.color && { color: 'slate' as const }) });
  }

  toTrash(id: string): void {
    this.map.set(id, { trashed: Date.now() });
  }

  restore(id: string): void {
    const info = this.map.get(id);
    if (!info) return;
    // Its folder may be gone, so use the first notebook then.
    const lost = info.parent && (!this.map.get(info.parent) || this.isTrashed(info.parent));
    const parent = lost ? this.notebooks()[0]?.id ?? null : info.parent;
    this.map.set(id, { trashed: undefined, parent });
    if (parent === null && info.type !== 'folder') {
      const notebook = this.add({ type: 'folder', name: 'My notebook', parent: null, color: 'navy' });
      this.map.set(id, { parent: notebook });
    }
  }

  /** Delete for good, with everything inside. */
  async destroy(id: string): Promise<void> {
    const item = this.get(id);
    if (!item) return;
    const gone = [item, ...this.under(id)];
    // Take them off the list first. If this is cut short, only unused space is left behind.
    this.doc.transact(() => {
      for (const i of gone) {
        this.map.delete(i.id);
        if (i.type === 'folder') this.deleted.set(i.id, 1);
      }
    });
    await this.settled();
    await this.clear(gone);
  }

  /** Free the space of items that are no longer listed. */
  private async clear(gone: Item[]): Promise<void> {
    const docs: string[] = [];
    for (const i of gone) {
      if (i.type === 'folder') continue;
      const note = await NoteDoc.open(i.id, this.storage);
      docs.push(NoteDoc.key(i.id), ...note.records.made.keys());
    }
    await this.storage.remove(docs);
    for (const i of gone) await this.storage.removeText(i.id);
    const files = new Set(gone.flatMap((i) => [
      ...(i.file ? [i.file] : []),
      ...[...this.pictures.keys()].filter((k) => k.startsWith(`${i.id}/`)).map((k) => k.slice(i.id.length + 1)),
    ]));
    const used = this.files();
    for (const file of files) if (!used.has(file)) await this.storage.removeFile(file);
  }

  // -------------------------------------------------- after other devices' changes

  /** Set right what changes from several devices can do to each other. */
  async settle(): Promise<void> {
    // Changes that build on something not here yet would look wrong.
    if (this.doc.store.pendingStructs) return;
    this.doc.transact(() => {
      for (const { id, parent } of this.items) {
        if (parent && !this.map.get(parent) && this.deleted.has(parent)) this.recover(id);
        else if (parent && this.isTopOfRing(id)) this.map.set(id, { parent: null, color: 'slate' });
      }
    });
    const gone = this.leftovers;
    this.leftovers = [];
    await this.clear(gone);
  }

  private recover(id: string): void {
    if (!this.map.get(RECOVERED)) this.add({ type: 'folder', name: 'Recovered notes', parent: null, color: 'slate' }, RECOVERED);
    this.map.set(RECOVERED, { trashed: undefined });
    this.map.set(id, { parent: RECOVERED });
  }

  /** Two devices can each move a folder into the other's. Every device then picks the same one to take out. */
  private isTopOfRing(id: string): boolean {
    const seen = new Set<string>();
    for (let at: string | null | undefined = id; at; at = this.map.get(at)?.parent) {
      if (seen.has(at)) return at === id && [...seen].every((other) => id <= other);
      seen.add(at);
    }
    return false;
  }

  /** The notebook made on the first start, if nothing has been done with it. */
  untouched(): string | undefined {
    const [only, more] = this.items;
    return only && !more && only.parent === null && only.name === 'My notebook' && !this.map.edits.size ? only.id : undefined;
  }
}

const byKind = (a: Item, b: Item) =>
  Number(b.type === 'folder') - Number(a.type === 'folder') ||
  (a.type === 'folder' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.changed - a.changed);
