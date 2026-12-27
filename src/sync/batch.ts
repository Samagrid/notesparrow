import type { Change } from '../storage/storage.ts';

/*
 * The files that carry changes between devices.
 *
 * Name: notes-<device>-<first>-<last>-<hash>.nsync
 * Each device numbers its own files. A file holds everything that device sent as numbers first to
 * last, so one that joins several others takes their place. The hash is the start of the SHA-256 of
 * the contents.
 *
 * Contents: "NSYNC", one byte for the version, then for each document two bytes with the length of
 * its name, its name in UTF-8, four bytes with the length of its change, and the change, which is
 * a Yjs update. Lengths have the high byte first.
 */

const MAGIC = 'NSYNC';
const VERSION = 1;

export function pack(changes: Change[]): Uint8Array<ArrayBuffer> {
  const names = changes.map((c) => new TextEncoder().encode(c.doc));
  const size = changes.reduce((sum, c, i) => sum + 6 + names[i]!.length + c.change.length, MAGIC.length + 1);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(MAGIC));
  out[MAGIC.length] = VERSION;
  let at = MAGIC.length + 1;
  changes.forEach(({ change }, i) => {
    const name = names[i]!;
    view.setUint16(at, name.length);
    out.set(name, at + 2);
    at += 2 + name.length;
    view.setUint32(at, change.length);
    out.set(change, at + 4);
    at += 4 + change.length;
  });
  return out;
}

export function unpack(bytes: Uint8Array): Change[] {
  const text = new TextDecoder();
  const start = MAGIC.length + 1;
  if (text.decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('This is not a file of changes.');
  if (bytes[MAGIC.length] !== VERSION) {
    throw new Error('Another device uses a newer version of NoteSparrow. Update it here to go on syncing.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const changes: Change[] = [];
  for (let at = start; at < bytes.length;) {
    const name = view.getUint16(at);
    const doc = text.decode(bytes.subarray(at + 2, at + 2 + name));
    at += 2 + name;
    const size = view.getUint32(at);
    changes.push({ doc, change: bytes.subarray(at + 4, at + 4 + size) });
    at += 4 + size;
  }
  return changes;
}

/** Numbers first to last of one device. */
export interface Span { device: string; first: number; last: number }

export const nameOf = ({ device, first, last }: Span, hash: string) => `notes-${device}-${first}-${last}-${hash.slice(0, 16)}.nsync`;

export function spanOf(name: string): Span & { hash: string } | null {
  const m = /^notes-([0-9a-f]+)-(\d+)-(\d+)-([0-9a-f]{16})\.nsync$/.exec(name);
  return m && { device: m[1]!, first: Number(m[2]), last: Number(m[3]), hash: m[4]! };
}

/** Which numbers have been received, as ranges in order that do not touch. */
export type Ranges = [first: number, last: number][];

export const covers = (ranges: Ranges, first: number, last: number) => ranges.some(([a, b]) => a <= first && last <= b);

export function addRange(ranges: Ranges, first: number, last: number): Ranges {
  const out: Ranges = [];
  for (const [a, b] of [...ranges, [first, last] as const].sort((x, y) => x[0] - y[0])) {
    const end = out.at(-1);
    if (end && a <= end[1] + 1) end[1] = Math.max(end[1], b);
    else out.push([a, b]);
  }
  return out;
}
