import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPoint, decodeStroke, drawOrder, encodeStroke, newStroke, roundPoint, type PenKind } from './stroke.ts';

const pen = (kind: PenKind = 'fountain') => ({ kind, color: '#0a2b4c', width: 2.6 });

test('a saved stroke comes back exactly the same', () => {
  const s = newStroke(pen());
  for (let i = 0; i < 500; i++) {
    addPoint(s, roundPoint({ x: 400 + 390 * Math.sin(i), y: 5000 * Math.cos(i / 3) - 20, p: Math.abs(Math.sin(i / 7)) }));
  }
  const bytes = encodeStroke(s);
  assert.ok(bytes.length < 500 * 8, `${bytes.length} bytes`);
  assert.deepEqual(decodeStroke(s.id, bytes), s);
  for (const kind of ['ballpoint', 'highlighter'] as const) {
    const other = { ...s, kind, box: { ...s.box } };
    assert.equal(decodeStroke(s.id, encodeStroke(other)).kind, kind);
  }
});

test('damaged or newer strokes are refused, not misread', () => {
  const s = newStroke(pen());
  addPoint(s, { x: 1, y: 2, p: 0.5 });
  const bytes = encodeStroke(s);
  assert.throws(() => decodeStroke('a', bytes.slice(0, -1)), /cut short/);
  bytes[0] = 3;
  assert.throws(() => decodeStroke('a', bytes), /newer/);
});

test('later strokes are drawn on top, in the same order everywhere', () => {
  const at = (id: string, time: number) => ({ ...newStroke(pen()), id, time });
  const all = [at('b', 2), at('a', 2), at('c', 1)];
  assert.deepEqual(all.sort(drawOrder).map((s) => s.id), ['c', 'a', 'b']);
});

test('strokes saved by the first version still open', () => {
  const s = newStroke(pen());
  addPoint(s, { x: 1, y: 2, p: 1 });
  addPoint(s, { x: 3, y: 4, p: 1 });
  const now = encodeStroke(s);
  const old = new Uint8Array([1, ...now.slice(1, 20), ...now.slice(21)]);
  assert.deepEqual(decodeStroke(s.id, old), s);
});
