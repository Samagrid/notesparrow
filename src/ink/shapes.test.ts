import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from './geometry.ts';
import { figure, neaten, type Figure } from './shapes.ts';

let seed = 1;
const shake = (size: number) => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647 - 0.5) * size;
};
/** Walk along the corners the way a slightly unsteady hand would. */
const hand = (corners: [number, number][], wobble = 5): Point[] => {
  const out: Point[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i]!];
    for (let t = 0; t < 1; t += 0.02) out.push({ x: a[0] + (b[0] - a[0]) * t + shake(wobble), y: a[1] + (b[1] - a[1]) * t + shake(wobble), p: 0.4 });
  }
  return out;
};
const round = (rx: number, ry: number, end = 6.2) => hand(Array.from({ length: 41 }, (_, i) => [300 + rx * Math.cos((i / 40) * end), 300 + ry * Math.sin((i / 40) * end)] as [number, number]), 0.5);
const unique = (points: Point[]) => new Set(points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size;

test('an almost level line becomes level', () => {
  const line = neaten(hand([[0, 0], [300, 8]]))!;
  assert.equal(line.length, 2);
  assert.equal(line[0]!.y, line[1]!.y);
});

test('a sloping line keeps its slope', () => {
  const [a, b] = neaten(hand([[0, 0], [200, 100]]))!;
  assert.ok(Math.abs(b!.y - a!.y - 98) < 8);
});

test('rough rectangles, squares and triangles become exact', () => {
  const rect = neaten(hand([[0, 0], [200, 6], [204, 100], [3, 97], [0, 4]]))!;
  assert.equal(unique(rect), 4);
  assert.equal(new Set(rect.map((p) => p.x)).size, 2);
  const square = neaten(hand([[0, 0], [100, 0], [104, 98], [2, 100], [0, 0]], 2))!;
  const xs = square.map((p) => p.x);
  const ys = square.map((p) => p.y);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - (Math.max(...ys) - Math.min(...ys))) < 1e-6);
  assert.equal(unique(neaten(hand([[0, 0], [200, 0], [100, 170], [2, 3]]))!), 3);
});

test('ovals and circles become smooth', () => {
  const circle = neaten(round(80, 86))!;
  const radii = circle.map((p) => Math.hypot(p.x - 300, p.y - 300));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 4);
  assert.ok(circle.length > 20);
  const oval = neaten(round(150, 60))!;
  assert.ok(Math.abs(Math.max(...oval.map((p) => p.x)) - 450) < 4);
});

test('writing is left alone', () => {
  assert.equal(neaten(hand([[0, 0], [30, 60], [60, 0], [90, 60], [120, 0], [150, 60]], 1)), null);
  assert.equal(neaten(hand([[0, 0], [5, 5]], 0)), null);
});

test('chosen shapes fill the space between where the pen landed and where it is', () => {
  const kinds: Figure[] = ['line', 'arrow', 'arrows', 'box', 'ellipse', 'triangle', 'diamond', 'axes'];
  for (const kind of kinds) {
    // Drawn towards the top left, which must work as well.
    const points = figure(kind, { x: 300, y: 260, p: 1 }, { x: 100, y: 60, p: 1 }, 2);
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    const size = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    for (const s of size) assert.ok(Math.abs(s - 200) < 12, `${kind}: ${s}`);
    assert.ok(points.every((p) => Number.isFinite(p.x + p.y)), kind);
  }
  assert.ok(figure('arrow', { x: 5, y: 5, p: 1 }, { x: 5, y: 5, p: 1 }, 2).every((p) => Number.isFinite(p.x + p.y)));
});
