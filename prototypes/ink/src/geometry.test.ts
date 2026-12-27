import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emptyBox, eraserHits, growBox, keepInSight, MAX_SCALE, MIN_SCALE, pinch, toWorld, zoomAt,
  type Stroke,
} from './geometry.ts';

const stroke = (...xy: [number, number][]): Stroke => {
  const box = emptyBox();
  for (const [x, y] of xy) growBox(box, x, y, 1);
  return { points: xy.map(([x, y]) => ({ x, y, p: 0.5 })), box };
};
const pt = (x: number, y: number) => ({ x, y, p: 0.5 });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('zoom keeps the point under the cursor still', () => {
  const v = { scale: 1.3, x: 40, y: -25 };
  const before = toWorld(v, 200, 300);
  const after = toWorld(zoomAt(v, 1.7, 200, 300), 200, 300);
  near(before.x, after.x);
  near(before.y, after.y);
});

test('zoom stops at its limits without moving the page', () => {
  const v = { scale: MAX_SCALE, x: 5, y: 6 };
  assert.deepEqual(zoomAt(v, 3, 100, 100), v);
  assert.equal(zoomAt(v, 0.0001, 0, 0).scale, MIN_SCALE);
});

test('pinch keeps each finger on the same page point', () => {
  const v = { scale: 1, x: 10, y: 20 };
  const [a0, b0, a1, b1] = [pt(100, 100), pt(200, 100), pt(90, 140), pt(290, 140)];
  const next = pinch(v, a0, b0, a1, b1);
  near(next.scale, 2);
  near(toWorld(next, a1.x, a1.y).x, toWorld(v, a0.x, a0.y).x);
  near(toWorld(next, b1.x, b1.y).x, toWorld(v, b0.x, b0.y).x);
  near(toWorld(next, a1.x, a1.y).y, toWorld(v, a0.x, a0.y).y);
});

test('pinch survives both fingers at one point', () => {
  const next = pinch({ scale: 1, x: 0, y: 0 }, pt(5, 5), pt(5, 5), pt(5, 5), pt(5, 5));
  assert.ok(Number.isFinite(next.scale) && Number.isFinite(next.x));
});

test('the page cannot be lost off screen', () => {
  const v = keepInSight({ scale: 1, x: 99999, y: -99999 }, { w: 800, h: 1100 }, { w: 1000, h: 700 });
  assert.ok(v.x < 1000 && v.y > -1100);
});

test('a fast eraser swipe that jumps over a line still hits it', () => {
  assert.ok(eraserHits(stroke([50, 0], [50, 100]), pt(0, 50), pt(100, 50), 2));
});

test('the eraser hits dots and leaves distant strokes alone', () => {
  assert.ok(eraserHits(stroke([10, 10]), pt(12, 10), pt(12, 10), 4));
  assert.ok(!eraserHits(stroke([10, 10]), pt(30, 10), pt(30, 10), 4));
  // Inside the stroke's bounding box, but far from its line.
  assert.ok(!eraserHits(stroke([0, 0], [100, 100]), pt(90, 10), pt(90, 10), 5));
});
