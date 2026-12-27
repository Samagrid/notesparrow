import * as Y from 'yjs';
import type { Library } from '../library/library.ts';
import { NoteDoc } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { REMOTE, showRemote } from '../pages/saved-doc.ts';
import { sha256 } from '../storage/hash.ts';
import type { Change, Storage } from '../storage/storage.ts';
import { addRange, covers, nameOf, pack, spanOf, unpack, type Ranges, type Span } from './batch.ts';
import { CloudError, troubleOf, type Account, type Cloud, type CloudFile } from './cloud.ts';

/*
 * Drives only store files, so the devices do the merging. Each device adds files with its own
 * changes and never touches another device's. Every device reads all of them, and Yjs gives the
 * same result whatever order they come in and however often.
 *
 * What makes it safe to stop at any moment:
 * - A change is listed for sending in the same step that saves it, and leaves the list only once
 *   the drive has it.
 * - A file's name is noted before the file is sent. If the answer never comes, the next file
 *   covers the same numbers again, so nothing depends on whether the first one arrived.
 * - Received changes are saved together with the note that they were received.
 * - If a device's files are gone, or another device uses its name, it takes a new name and sends
 *   everything it has again.
 */

interface Mine {
  name: string;
  size: number;
  /** Known once the drive has answered. */
  id?: string;
}

interface State {
  account: Account;
  device: string;
  /** The last number the drive is known to have, and the last one used. */
  sent: number;
  tried: number;
  mine: Mine[];
  /** Files of this device that should be gone. The drive may still list them for a while. */
  dropped: string[];
  seen: Record<string, Ranges>;
  /** Documents that came in and still have to be looked through, for search and pictures. */
  check: string[];
  /** Files from before everything was sent again. They go once that is done. */
  old: { name: string; id: string }[];
  /** The notebook from the first start, to be dropped if there are others. */
  fresh?: string;
}

/** What is left after syncing is turned off, in case it is turned on again. */
export type Previous = Pick<State, 'account' | 'device' | 'tried' | 'mine'>;

export interface Hooks {
  /** These documents changed, for other tabs. */
  received?(docs: string[]): void;
  /** These notes may look different now. */
  changed?(items: string[]): void;
  /** Something about the PDF files changed. */
  moved?(): void;
  /** True while the user is writing, so that heavy work can wait. */
  busy?(): boolean;
}

const MB = 1024 * 1024;
const LIST_AGAIN_MS = 10 * 60_000;
const UNUSED_MS = 5 * 60_000;
const JOIN_AT = 8;
const JOIN_LIMIT = 8 * MB;
const PDF = /^([0-9a-f]{64})\.pdf$/;
const PIECE = 4 * MB;
/** Pieces of a PDF asked for at once. One at a time, most of the wait is for answers to begin. */
const AT_ONCE = 5;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const newDevice = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);

export class SyncEngine {
  /** PDFs on their way, with the fraction done. */
  readonly moving = new Map<string, number>();
  /** PDFs that are not on this device yet. Those of notes in the trash wait until they are put back. */
  missing = new Set<string>();
  /** PDFs that only this device has so far. */
  unsent = new Set<string>();
  /** The PDF to fetch before any other. */
  first = '';

  private readonly cloud: Cloud;
  private readonly storage: Storage;
  private readonly library: Library;
  private readonly hooks: Hooks;
  private files: CloudFile[] | null = null;
  private mark = '';
  private listedAt = 0;
  private listsSince = 0;
  /** Which note each page is in. */
  private where: Map<string, string> | null = null;
  private readonly damaged = new Set<string>();
  private readonly unused = new Map<string, number>();
  private readonly now: () => number;

  constructor(cloud: Cloud, storage: Storage, library: Library, hooks: Hooks = {}, now = Date.now) {
    this.cloud = cloud;
    this.storage = storage;
    this.library = library;
    this.hooks = hooks;
    this.now = now;
  }

  private async load(): Promise<State | null> {
    return JSON.parse((await this.storage.syncState()) ?? 'null');
  }

  async account(): Promise<Account | null> {
    return (await this.load())?.account ?? null;
  }

  async connect(account: Account, previous?: Previous | null): Promise<void> {
    if ((await this.load())?.account.id === account.id) return;
    const again = previous?.account.id === account.id ? previous : null;
    await this.begin({
      account,
      seen: again ? { [again.device]: [[1, again.tried]] } : {},
      old: again ? kept(again.mine) : [],
      fresh: this.library.untouched(),
    });
  }

  private async begin(from: Partial<State> & { account: Account }): Promise<State> {
    const state: State = { device: newDevice(), sent: 0, tried: 0, mine: [], dropped: [], seen: {}, check: [], old: [], ...from };
    await this.storage.beginSync(JSON.stringify(state));
    this.files = null;
    return state;
  }

  async disconnect(): Promise<Previous | null> {
    const state = await this.load();
    await this.storage.endSync();
    this.files = null;
    return state && { account: state.account, device: state.device, tried: state.tried, mine: state.mine };
  }

  /** Bring this device and the drive up to date with each other, apart from PDF files. */
  async run(full = false): Promise<void> {
    let state = await this.load();
    if (!state) return;
    for (let tries = 0; ; tries++) {
      try {
        const mark = await this.cloud.mark();
        if (mark !== this.mark) this.listsSince = 0;
        // Twice after a change, because a new file can be missing from the list at first.
        if (full || !this.files || this.listsSince < 2 || this.now() - this.listedAt > LIST_AGAIN_MS) {
          this.files = await this.cloud.list();
          this.listedAt = this.now();
          state = await this.checkMine(state);
          await this.pull(state);
          this.mark = mark;
          this.listsSince++;
        }
        break;
      } catch (error) {
        this.files = null;
        // Another device has just joined its files. The next list has the new one.
        if (troubleOf(error) !== 'gone' || tries >= 4) throw error;
      }
    }
    await this.look(state);
    await this.push(state);
    await this.join(state);
    await this.clean(state);
  }

  private save(state: State, sentUpTo?: number): Promise<void> {
    return this.storage.saveSync(JSON.stringify(state), sentUpTo);
  }

  private async calm(): Promise<void> {
    while (this.hooks.busy?.()) await wait(200);
  }

  // ---------------------------------------------------------------- receiving

  private async checkMine(state: State): Promise<State> {
    const names = new Set(this.files!.map((f) => f.name));
    const known = new Set([...state.mine.map((m) => m.name), ...state.dropped]);
    let wrong = [...names].some((name) => spanOf(name)?.device === state.device && !known.has(name));
    for (const m of state.mine) {
      if (m.id && !names.has(m.name) && !await this.cloud.exists(m.id)) wrong = true;
    }
    if (!wrong) return state;
    console.warn('This device’s files in the drive are not as it left them, so it sends everything again.');
    const { files } = this;
    const next = await this.begin({
      ...state, device: newDevice(), sent: 0, tried: 0, mine: [], dropped: [],
      seen: { ...state.seen, [state.device]: [[1, state.tried]] },
      old: [...state.old, ...kept(state.mine)],
    });
    this.files = files;
    return next;
  }

  private async pull(state: State): Promise<void> {
    const wanted = this.files!
      .flatMap((file) => {
        const span = spanOf(file.name);
        return span && span.device !== state.device && !this.damaged.has(file.id) ? [{ file, span }] : [];
      })
      // Joined files first, since they save reading the ones they replace.
      .sort((a, b) => (b.span.last - b.span.first) - (a.span.last - a.span.first) || a.span.first - b.span.first);
    const needed = ({ span }: { span: Span }) => !covers(state.seen[span.device] ?? [], span.first, span.last);
    for (let i = 0; i < wanted.length;) {
      const next: typeof wanted = [];
      while (next.length < 4 && i < wanted.length) {
        const w = wanted[i++]!;
        const joined = next.some((n) => n.span.device === w.span.device && n.span.first <= w.span.first && n.span.last >= w.span.last);
        if (!joined && needed(w)) next.push(w);
      }
      const all = await Promise.all(next.map((w) => this.cloud.read(w.file.id)));
      for (const [k, { file, span }] of next.entries()) {
        const bytes = all[k]!;
        if (!(await sha256(bytes)).startsWith(span.hash)) {
          console.error('A file in the drive is damaged', file.name);
          this.damaged.add(file.id);
          continue;
        }
        await this.calm();
        await this.take(state, span, unpack(bytes));
      }
    }
  }

  private async take(state: State, span: Span, changes: Change[]): Promise<void> {
    const revive = await this.deletedButUsed(changes);
    state.check = [...new Set([...state.check, ...changes.map((c) => c.doc)])];
    const parts: Change[][] = [[]];
    let size = 0;
    for (const c of changes) {
      if (size > 2 * MB) {
        parts.push([]);
        size = 0;
      }
      parts.at(-1)!.push(c);
      size += c.change.length;
    }
    for (const [i, part] of parts.entries()) {
      // Only the last part counts the file as received. Taking a part twice does no harm.
      if (i === parts.length - 1) state.seen[span.device] = addRange(state.seen[span.device] ?? [], span.first, span.last);
      await this.storage.receive(part, JSON.stringify(state));
      for (const { doc, change } of part) showRemote(this.storage, doc, [change]);
      this.hooks.received?.(part.map((c) => c.doc));
    }
    for (const [item, page] of revive) {
      const note = await NoteDoc.open(item, this.storage);
      const revived: Uint8Array[] = [];
      note.doc.on('update', (change: Uint8Array) => revived.push(change));
      note.revive(page);
      await note.settled();
      showRemote(this.storage, NoteDoc.key(item), revived);
      this.hooks.received?.([NoteDoc.key(item)]);
    }
  }

  /** Pages that one device deleted while another wrote on them. They must stay. */
  private async deletedButUsed(changes: Change[]): Promise<[item: string, page: string][]> {
    const sending = new Set(await this.storage.docsToSend());
    if (!sending.size) return [];
    const found: [string, string][] = [];
    for (const { doc, change } of changes) {
      if (doc.startsWith('note:')) {
        const item = doc.slice(5);
        const note = await NoteDoc.open(item, this.storage);
        const before = new Set(note.pages().map((p) => p.id));
        Y.applyUpdate(note.doc, change, REMOTE);
        for (const { id } of note.pages()) before.delete(id);
        for (const page of before) if (sending.has(page)) found.push([item, page]);
      } else if (doc !== 'library') {
        const item = (await this.pagesIn()).get(doc);
        if (!item || !sending.has(NoteDoc.key(item))) continue;
        if (!(await NoteDoc.open(item, this.storage)).records.get(doc)?.removed) continue;
        const page = await PageDoc.open(doc, this.storage);
        const before = Y.encodeStateVector(page.doc).join();
        Y.applyUpdate(page.doc, change, REMOTE);
        if (Y.encodeStateVector(page.doc).join() !== before) found.push([item, doc]);
      }
    }
    return found;
  }

  private async pagesIn(): Promise<Map<string, string>> {
    if (!this.where) {
      const where = new Map<string, string>();
      for (const { id, type } of this.library.items) {
        if (type === 'folder') continue;
        for (const page of (await NoteDoc.open(id, this.storage)).records.made.keys()) where.set(page, id);
      }
      this.where = where;
    }
    return this.where;
  }

  /** Put right and make findable what came in. */
  private async look(state: State): Promise<void> {
    if (state.fresh && this.library.notebooks().length > 1) {
      const [only] = this.library.items.filter((i) => i.id === state.fresh);
      if (only?.name === 'My notebook' && !this.library.items.some((i) => i.parent === only.id)) await this.library.destroy(only.id);
    }
    if (state.fresh) {
      delete state.fresh;
      await this.save(state);
    }
    if (!state.check.length) return;
    await this.library.settle();
    await this.library.settled();
    const notes = state.check.filter((d) => d.startsWith('note:')).map((d) => d.slice(5));
    // Pages drawn on this device may have been added since the map was made, so look again.
    if (notes.length || state.check.some((d) => d !== 'library' && !this.where?.has(d))) this.where = null;
    const where = await this.pagesIn();
    const items = new Set(notes);
    for (const doc of state.check) {
      const item = where.get(doc);
      if (!item || !this.library.get(item)) continue;
      items.add(item);
      await this.calm();
      const text = (await PageDoc.open(doc, this.storage)).typed();
      await this.storage.setText([{ item, page: doc, source: 'typed', text }]);
    }
    state.check = [];
    await this.save(state);
    this.hooks.changed?.([...items].filter((i) => this.library.get(i)));
  }

  // ------------------------------------------------------------------ sending

  private async push(state: State): Promise<void> {
    for (;;) {
      const { changes, upTo } = await this.storage.toSend(PIECE);
      if (!changes.length) return;
      const file = await this.send(state, { first: state.sent + 1, last: state.tried + 1 }, merge(changes));
      state.sent = state.tried;
      // An earlier try that got no answer is covered by this file, whether it arrived or not.
      this.drop(state, state.mine.filter((m) => !m.id));
      state.mine.push(file);
      await this.save(state, upTo);
    }
  }

  private async send(state: State, numbers: { first: number; last: number }, changes: Change[]): Promise<Required<Mine>> {
    const bytes = pack(changes);
    const name = nameOf({ device: state.device, ...numbers }, await sha256(bytes));
    state.tried = Math.max(state.tried, numbers.last);
    state.mine.push({ name, size: bytes.length });
    state.dropped = state.dropped.filter((n) => n !== name);
    await this.save(state);
    const file = await this.cloud.write(name, bytes.length, async (start, end) => bytes.subarray(start, end));
    this.files?.push(file);
    state.mine = state.mine.filter((m) => m.name !== name);
    return { name, id: file.id, size: bytes.length };
  }

  private drop(state: State, files: Mine[]): void {
    const names = files.map((f) => f.name);
    state.mine = state.mine.filter((m) => !names.includes(m.name));
    state.dropped = [...state.dropped, ...names].slice(-300);
  }

  /** Join this device's latest files when there are many, so that the drive stays tidy. */
  private async join(state: State): Promise<void> {
    const mine = state.mine.filter((m): m is Required<Mine> => !!m.id)
      .map((m) => ({ ...m, span: spanOf(m.name)! })).sort((a, b) => b.span.last - a.span.last);
    let count = 0;
    // A much bigger file is left out, or every change would send it again.
    for (let size = 0; count < mine.length; count++) {
      const next = mine[count]!.size;
      if ((count >= JOIN_AT && next > size * 2) || size + next > JOIN_LIMIT) break;
      size += next;
    }
    if (count < JOIN_AT) return;
    const parts = mine.slice(0, count).reverse();
    const changes: Change[] = [];
    for (const part of parts) changes.push(...unpack(await this.cloud.read(part.id)));
    const file = await this.send(
      state,
      { first: parts[0]!.span.first, last: parts.at(-1)!.span.last },
      await this.living(merge(changes), count === mine.length),
    );
    this.drop(state, parts);
    state.mine.push(file);
    await this.save(state);
    // If this is cut short, clean() removes the rest when they are listed.
    for (const part of parts) await this.forget(part);
  }

  /** Leave out what belongs to notes that were deleted for good. */
  private async living(changes: Change[], all: boolean): Promise<Change[]> {
    if (!all) return changes;
    this.where = null;
    const where = await this.pagesIn();
    return changes.filter(({ doc }) => {
      if (doc === 'library') return true;
      const item = doc.startsWith('note:') ? doc.slice(5) : where.get(doc);
      return item !== undefined && this.library.get(item) !== undefined;
    });
  }

  private async clean(state: State): Promise<void> {
    const gone = new Set([...state.dropped, ...state.old.map((o) => o.name)]);
    const ids = new Map(state.mine.map((m) => [m.name, m.id]));
    // A file can be there twice when the first answer never came.
    const files = this.files!.filter((f) => gone.has(f.name) || (ids.get(f.name) ?? f.id) !== f.id);
    const listed = new Set(files.map((f) => f.id));
    for (const { id } of [...files, ...state.old.filter((o) => !listed.has(o.id))]) {
      await this.forget({ id });
    }
    if (!state.old.length) return;
    state.old = [];
    await this.save(state);
  }

  // ---------------------------------------------------------------- PDF files

  /** Send and fetch PDFs, one after another. Call it after run(). */
  async moveFiles(): Promise<void> {
    const skip = new Set<string>();
    for (;;) {
      if (!await this.load() || !this.files) return;
      const cloud = new Map<string, CloudFile>();
      for (const file of [...this.files].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const id = PDF.exec(file.name)?.[1];
        if (!id) continue;
        if (!cloud.has(id)) cloud.set(id, file);
        // Two devices added the same PDF at the same moment. All of them keep the same one.
        else await this.forget(file);
      }
      const used = new Set<string>();
      const needed = new Set<string>();
      for (const { id, file } of this.library.items) {
        if (file === undefined) continue;
        used.add(file);
        if (!this.library.isTrashed(id)) needed.add(file);
      }
      const sizes = new Map<string, number>();
      for (const id of needed) if (await this.storage.hasFile(id)) sizes.set(id, await this.storage.fileSize(id));
      this.unsent = new Set([...sizes.keys()].filter((id) => !cloud.has(id)));
      this.missing = new Set([...needed].filter((id) => !sizes.has(id)));
      this.hooks.moved?.();
      await this.forgetUnused(cloud, used);

      const down = [...this.missing].filter((id) => cloud.has(id) && !skip.has(id))
        .sort((a, b) => Number(b === this.first) - Number(a === this.first) || cloud.get(a)!.size - cloud.get(b)!.size)[0];
      // The list that mentions a PDF goes first, so a PDF that nothing mentions is not needed.
      const up = (await this.storage.toSend(1)).upTo ? undefined : [...this.unsent].filter((id) => !skip.has(id))
        .sort((a, b) => sizes.get(a)! - sizes.get(b)!)[0];
      const id = this.first && this.first === down ? down : up ?? down;
      if (!id) return;
      skip.add(id);
      const progress = (done: number) => {
        this.moving.set(id, done);
        this.hooks.moved?.();
      };
      progress(0);
      try {
        if (id === up) {
          this.files?.push(await this.cloud.write(`${id}.pdf`, sizes.get(id)!, (a, b) => this.storage.readFile(id, a, b), progress));
        } else {
          await this.fetch(cloud.get(id)!, id, progress);
          this.hooks.changed?.(this.library.items.filter((i) => i.file === id).map((i) => i.id));
        }
      } catch (error) {
        if (troubleOf(error) !== 'gone') throw error;
        this.files = this.files?.filter((f) => f.id !== cloud.get(id)?.id) ?? null;
      } finally {
        this.moving.delete(id);
        this.hooks.moved?.();
      }
    }
  }

  private async fetch(file: CloudFile, id: string, onProgress: (done: number) => void): Promise<void> {
    const { cloud } = this;
    let at = 0;
    const coming: { size: number; piece: Promise<Uint8Array> }[] = [];
    const stream = () => new ReadableStream<Uint8Array>({
      async pull(out) {
        for (; coming.length < AT_ONCE && at < file.size; at += PIECE) {
          const end = Math.min(file.size, at + PIECE);
          const piece = cloud.read(file.id, at, end);
          // If an earlier piece fails, nobody waits for this one any more.
          piece.catch(() => {});
          coming.push({ size: end - at, piece });
        }
        const next = coming.shift();
        if (!next) return out.close();
        const piece = await next.piece;
        if (piece.length !== next.size) throw new CloudError('busy', 'The drive sent only a part of a PDF.');
        out.enqueue(piece);
      },
    }, { highWaterMark: 1 });
    const got = await this.storage.addFile({ size: file.size, stream }, onProgress);
    if (got === id) return;
    if (!this.library.items.some((i) => i.file === got)) await this.storage.removeFile(got);
    throw new Error('A PDF in the drive is damaged.');
  }

  /** Delete PDFs that belonged to notes that are gone, once that has been so for a while. */
  private async forgetUnused(cloud: Map<string, CloudFile>, used: Set<string>): Promise<void> {
    for (const [id, file] of cloud) {
      if (used.has(id)) this.unused.delete(id);
      else if (!this.unused.has(id)) this.unused.set(id, this.now());
      else if (this.now() - this.unused.get(id)! > UNUSED_MS && this.listedAt > this.unused.get(id)! + UNUSED_MS) {
        await this.forget(file);
        this.unused.delete(id);
      }
    }
  }

  private async forget(file: { id: string }): Promise<void> {
    await this.cloud.remove(file.id);
    this.files = this.files?.filter((f) => f.id !== file.id) ?? null;
  }
}

const kept = (mine: Mine[]) => mine.flatMap(({ name, id }) => (id ? [{ name, id }] : []));

/** One change for each document, in the order the documents first appear. */
function merge(changes: Change[]): Change[] {
  const docs = new Map<string, Uint8Array[]>();
  for (const { doc, change } of changes) docs.set(doc, [...(docs.get(doc) ?? []), change]);
  return [...docs].map(([doc, all]) => ({ doc, change: all.length > 1 ? Y.mergeUpdates(all) : all[0]! }));
}
