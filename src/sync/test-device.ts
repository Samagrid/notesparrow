import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { addPoint, newStroke } from '../ink/stroke.ts';
import { Library } from '../library/library.ts';
import { DEFAULT_PAPER, newPage, NoteDoc } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import type { Storage } from '../storage/storage.ts';
import { SyncEngine, type Previous } from './engine.ts';
import { FakeDrive } from './fake-drive.ts';
import { GoogleDrive } from './google-drive.ts';

export const page = () => newPage(DEFAULT_PAPER, 'a4');
export const stroke = () => {
  const s = newStroke({ kind: 'ballpoint', color: '#000000', width: 2 });
  addPoint(s, { x: 1, y: 1, p: 0.5 });
  return s;
};

/** The same numbers every time for the same seed. */
export function dice(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/** One device: what it has stored, and the app running on it. */
export class Device {
  readonly name: string;
  readonly store = new MemoryStorage();
  readonly drive: FakeDrive;
  library!: Library;
  engine!: SyncEngine;
  storage!: Storage;
  received: string[] = [];
  private life = { over: false };
  /** Pages kept open, as in the editor. */
  open = new Map<string, PageDoc>();

  constructor(name: string, drive: FakeDrive) {
    this.name = name;
    this.drive = drive;
  }

  static async start(name: string, drive: FakeDrive): Promise<Device> {
    const device = new Device(name, drive);
    await device.start();
    return device;
  }

  /** Start the app, or start it again after it was closed by force. */
  async start(): Promise<void> {
    this.life.over = true;
    const life = this.life = { over: false };
    this.open = new Map();
    // Nothing that a closed app still had to do may happen any more.
    this.storage = new Proxy(this.store, {
      get: (store, key: keyof MemoryStorage) => {
        const value = store[key];
        if (typeof value !== 'function') return value;
        return (...args: never[]) => (life.over ? new Promise(() => {}) : (value as (...a: never[]) => unknown).apply(store, args));
      },
    }) as unknown as Storage;
    this.library = await Library.open(this.storage);
    const drive = new GoogleDrive(async () => 'test-ann', {
      fetch: (async (...a: Parameters<typeof fetch>) => {
        if (life.over) return new Promise(() => {});
        const answer = await this.drive.fetch(...a);
        return life.over ? new Promise(() => {}) : answer;
      }) as typeof fetch,
      pause: 0,
    });
    this.engine = new SyncEngine(drive, this.storage, this.library, { received: (docs) => this.received.push(...docs) }, () => this.drive.now());
  }

  async connect(previous?: Previous | null): Promise<void> {
    await this.engine.connect({ id: 'ann', name: 'ann@example.com' }, previous);
  }

  async sync(): Promise<void> {
    await this.engine.run();
    await this.engine.moveFiles();
  }

  note = (item: string) => NoteDoc.open(item, this.storage);

  async page(id: string): Promise<PageDoc> {
    let doc = this.open.get(id);
    if (!doc) this.open.set(id, doc = await PageDoc.open(id, this.storage));
    return doc;
  }

  async draw(id: string, s = stroke()): Promise<string> {
    const doc = await this.page(id);
    doc.change({ set: [s], remove: [] });
    await doc.settled();
    return s.id;
  }

  /** Everything a person can see, read from what is stored. */
  async seen(): Promise<unknown> {
    const library = await Library.open(this.store);
    const all = [];
    for (const item of [...library.items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const pages = item.type === 'folder' ? [] : (await NoteDoc.open(item.id, this.store)).pages();
      const drawn = [];
      for (const p of pages) {
        const doc = await PageDoc.open(p.id, this.store);
        drawn.push({ ...p, ink: doc.strokes().map((s) => s.id).sort(), text: doc.typed(), boxes: doc.boxes().map(({ id, x, y, w }) => [id, x, y, w]).sort(), pictures: doc.pictures() });
      }
      all.push({ ...item, pages: drawn });
    }
    return all;
  }
}

export async function settle(devices: Device[]): Promise<void> {
  for (let i = 0; i < 4; i++) for (const d of devices) await d.sync();
}

export async function same(devices: Device[]): Promise<void> {
  const [first, ...others] = await Promise.all(devices.map((d) => d.seen()));
  for (const [i, other] of others.entries()) assert.deepEqual(other, first, `${devices[i + 1]!.name} differs from ${devices[0]!.name}`);
}

export async function type(doc: PageDoc, box: string, text: string): Promise<void> {
  const { body } = doc.boxes().find((b) => b.id === box)!;
  doc.doc.transact(() => {
    let line = body.get(0) as Y.XmlElement | undefined;
    if (!line) body.insert(0, [line = new Y.XmlElement('paragraph')]);
    if (!line.length) line.insert(0, [new Y.XmlText()]);
    const words = line.get(0) as Y.XmlText;
    words.insert(words.length, text);
  });
  await doc.settled();
}
