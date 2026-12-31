import { sha256 } from './hash.ts';
import { fold, type Change, type Source, type Storage, type TextRow } from './storage.ts';

/** Keeps everything in memory, for tests. */
export class MemoryStorage implements Storage {
  rows: { number: number; doc: string; change: Uint8Array }[] = [];
  files = new Map<string, Uint8Array>();
  text = new Map<string, TextRow>();
  sending: { number: number; doc: string; change: Uint8Array }[] = [];
  state: string | null = null;
  next = 1;
  broken = false;

  async load(doc: string) {
    const rows = this.rows.filter((r) => r.doc === doc);
    return { changes: rows.map((r) => r.change), upTo: rows.at(-1)?.number ?? 0 };
  }
  async append(doc: string, change: Uint8Array) {
    if (this.broken) throw new Error('disk full');
    this.rows.push({ number: this.next++, doc, change });
    if (this.state !== null) this.sending.push({ number: this.next++, doc, change });
  }
  async compact(doc: string, upTo: number, change: Uint8Array) {
    this.rows = this.rows.filter((r) => r.doc !== doc || r.number > upTo);
    this.rows.push({ number: this.next++, doc, change });
  }
  async remove(docs: string[]) {
    this.rows = this.rows.filter((r) => !docs.includes(r.doc));
  }

  async addFile(file: Source) {
    const bytes = new Uint8Array(await new Response(file.stream() as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer());
    const id = await sha256(bytes);
    this.files.set(id, bytes);
    return id;
  }
  async hasFile(id: string) { return this.files.has(id); }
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

  async syncState() { return this.state; }
  async beginSync(state: string) {
    this.state = state;
    this.sending = this.rows.map((r) => ({ ...r, number: this.next++ }));
  }
  async saveSync(state: string, sentUpTo = 0) {
    this.state = state;
    this.sending = this.sending.filter((r) => r.number > sentUpTo);
  }
  async endSync() {
    this.state = null;
    this.sending = [];
  }
  async toSend(limit: number) {
    let size = 0;
    const rows = this.sending.filter((r) => size < limit && (size += r.change.length, true));
    return { changes: rows.map(({ doc, change }) => ({ doc, change })), upTo: rows.at(-1)?.number ?? 0 };
  }
  async docsToSend() { return [...new Set(this.sending.map((r) => r.doc))]; }
  async receive(changes: Change[], state: string) {
    for (const { doc, change } of changes) this.rows.push({ number: this.next++, doc, change });
    this.state = state;
  }
}
