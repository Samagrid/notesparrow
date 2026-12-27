import { emptyBox, growBox, type Point, type Stroke } from './geometry.ts';

/** A fountain pen follows pressure, a ballpoint is even, and a highlighter lets ink show through. */
export type PenKind = 'fountain' | 'ballpoint' | 'highlighter';
const KINDS: PenKind[] = ['fountain', 'ballpoint', 'highlighter'];

export interface Pen {
  kind: PenKind;
  color: string;
  width: number;
}

export interface InkStroke extends Stroke {
  id: string;
  kind: PenKind;
  /** When it was drawn, in milliseconds. Later strokes are drawn on top. */
  time: number;
  /** For example #1b2a4a. */
  color: string;
  width: number;
}

export const strokeWidth = (s: InkStroke, pressure: number) =>
  s.kind === 'fountain' ? s.width * (0.3 + 1.4 * pressure) : s.width;

export function newStroke({ kind, color, width }: Pen): InkStroke {
  return { id: crypto.randomUUID(), kind, time: Date.now(), color, width: Math.fround(width), points: [], box: emptyBox() };
}

/** The same ink along a different line. */
export function redraw(s: InkStroke, points: Point[], changes: Partial<InkStroke> = {}): InkStroke {
  const copy: InkStroke = { ...s, ...changes, points: [], box: emptyBox() };
  for (const p of points) addPoint(copy, roundPoint(p));
  return copy;
}

export function addPoint(s: InkStroke, p: Point): void {
  s.points.push(p);
  growBox(s.box, p.x, p.y, strokeWidth(s, 1));
}

export const drawOrder = (a: InkStroke, b: InkStroke) =>
  a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Saved form: version, colour (3 bytes), width, time, number of points, kind of pen, then for each
// point the change in x and y since the last one, in hundredths of a page unit, and the pressure.
// Version 1 had no kind, and every stroke was a fountain pen.
const VERSION = 2;
const HEADER = 21;
const STEPS = 100;

/** Round a point as saving does, so that a stroke looks the same after reopening. */
export const roundPoint = ({ x, y, p }: Point): Point => ({
  x: Math.round(x * STEPS) / STEPS,
  y: Math.round(y * STEPS) / STEPS,
  p: Math.round(p * 255) / 255,
});

export function encodeStroke(s: InkStroke): Uint8Array {
  const bytes = new Uint8Array(HEADER + s.points.length * 11);
  const head = new DataView(bytes.buffer);
  head.setUint8(0, VERSION);
  const color = parseInt(s.color.slice(1), 16);
  head.setUint8(1, color >> 16);
  head.setUint16(2, color & 0xffff);
  head.setFloat32(4, s.width);
  head.setFloat64(8, s.time);
  head.setUint32(16, s.points.length);
  head.setUint8(20, KINDS.indexOf(s.kind));
  let at = HEADER;
  const write = (change: number) => {
    // Small changes in either direction take one or two bytes.
    let n = ((change << 1) ^ (change >> 31)) >>> 0;
    while (n > 127) {
      bytes[at++] = (n & 127) | 128;
      n >>>= 7;
    }
    bytes[at++] = n;
  };
  let x = 0;
  let y = 0;
  for (const p of s.points) {
    const nx = Math.round(p.x * STEPS);
    const ny = Math.round(p.y * STEPS);
    write(nx - x);
    write(ny - y);
    bytes[at++] = Math.round(p.p * 255);
    x = nx;
    y = ny;
  }
  return bytes.slice(0, at);
}

export function decodeStroke(id: string, bytes: Uint8Array): InkStroke {
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = head.getUint8(0);
  const kind = version === 1 ? 'fountain' : KINDS[head.getUint8(20)];
  if (version > VERSION || !kind) throw new Error(`Stroke format ${version} is newer than this app`);
  const s: InkStroke = {
    id,
    kind,
    time: head.getFloat64(8),
    color: `#${((head.getUint8(1) << 16) | head.getUint16(2)).toString(16).padStart(6, '0')}`,
    width: head.getFloat32(4),
    points: [],
    box: emptyBox(),
  };
  let at = version === 1 ? HEADER - 1 : HEADER;
  const byte = () => {
    if (at >= bytes.length) throw new Error('Stroke is cut short');
    return bytes[at++]!;
  };
  const read = () => {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      const b = byte();
      n |= (b & 127) << shift;
      if (b < 128) return (n >>> 1) ^ -(n & 1);
    }
  };
  let x = 0;
  let y = 0;
  for (let left = head.getUint32(16); left > 0; left--) {
    x += read();
    y += read();
    addPoint(s, { x: x / STEPS, y: y / STEPS, p: byte() / 255 });
  }
  return s;
}
