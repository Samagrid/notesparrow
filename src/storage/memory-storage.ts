import { fold, type Storage, type TextRow } from './storage.ts';

/** Keeps everything in memory, for tests. */
export class MemoryStorage implements Storage {
  rows: { number: number; doc: string; change: Uint8Array }[] = [];
  files = new Map<string, Uint8Array>();
  text = new Map<string, TextRow>();
  next = 1;
  broken = false;

  async load(doc: string) {
    const rows = this.rows.filter((r) => r.doc === doc);
    return { changes: rows.map((r) => r.change), upTo: rows.at(-1)?.number ?? 0 };
  }
  async append(doc: string, change: Uint8Array) {
    if (this.broken) throw new Error('disk full');
    this.rows.push({ number: this.next++, doc, change });
  }
  async compact(doc: string, upTo: number, change: Uint8Array) {
    this.rows = this.rows.filter((r) => r.doc !== doc || r.number > upTo);
    await this.append(doc, change);
  }
  async remove(docs: string[]) {
    this.rows = this.rows.filter((r) => !docs.includes(r.doc));
  }

  async addFile(file: Blob) {
    const id = `file-${this.files.size + 1}`;
    this.files.set(id, new Uint8Array(await file.arrayBuffer()));
    return id;
  }
  async fileSize(id: string) { return this.files.get(id)!.length; }
  async readFile(id: string, start: number, end: number) { return this.files.get(id)!.slice(start, end); }
  async removeFile(id: string) { this.files.delete(id); }

  async setText(rows: TextRow[]) {
    for (const row of rows) {
      const key = `${row.item}/${row.page}/${row.source}`;
      if (row.text) this.text.set(key, row);
      else this.text.delete(key);
    }
  }
  async getText(item: string) { return [...this.text.values()].filter((r) => r.item === item); }
  async searchText(words: string[], limit: number) {
    return [...this.text.values()].filter((r) => words.every((w) => fold(r.text).includes(w))).slice(0, limit);
  }
  async removeText(item: string) {
    for (const [key, row] of this.text) if (row.item === item) this.text.delete(key);
  }
}
