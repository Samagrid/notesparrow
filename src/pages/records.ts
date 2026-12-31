import * as Y from 'yjs';

/**
 * A list of records whose fields can be changed on two devices at once. A Y.Map keeps only one of
 * two changes to the same key, so each changed field gets a key of its own in `edits`. Its value is
 * a list with the new value, or an empty list when the field was removed.
 */
export class Records<T extends object> {
  readonly made: Y.Map<T>;
  readonly edits: Y.Map<unknown[]>;
  private known: Map<string, T> | null = null;

  constructor(made: Y.Map<T>, edits: Y.Map<unknown[]>) {
    this.made = made;
    this.edits = edits;
    const stale = () => { this.known = null; };
    made.observe(stale);
    edits.observe(stale);
  }

  all(): ReadonlyMap<string, T> {
    if (this.known) return this.known;
    const all = new Map([...this.made].map(([id, record]) => [id, { ...record }] as [string, T]));
    for (const [key, value] of this.edits) {
      const cut = key.indexOf('/');
      const record = all.get(key.slice(0, cut)) as Record<string, unknown> | undefined;
      if (!record) continue;
      if (value.length) record[key.slice(cut + 1)] = value[0];
      else delete record[key.slice(cut + 1)];
    }
    return (this.known = all);
  }

  get(id: string): T | undefined {
    return this.all().get(id);
  }

  add(id: string, record: T): void {
    this.made.set(id, record);
    this.known = null;
  }

  /** Change some fields. Undefined removes a field. */
  set(id: string, change: Partial<T>): void {
    const now = this.get(id);
    if (!now) return;
    this.made.doc!.transact(() => {
      for (const [field, value] of Object.entries(change)) {
        if (now[field as keyof T] !== value) this.edits.set(`${id}/${field}`, value === undefined ? [] : [value]);
      }
    });
    this.known = null;
  }

  delete(id: string): void {
    this.made.delete(id);
    for (const key of [...this.edits.keys()]) if (key.startsWith(`${id}/`)) this.edits.delete(key);
    this.known = null;
  }

  observe(tell: (e: Y.YMapEvent<any>) => void): () => void {
    this.made.observe(tell);
    this.edits.observe(tell);
    return () => {
      this.made.unobserve(tell);
      this.edits.unobserve(tell);
    };
  }
}
