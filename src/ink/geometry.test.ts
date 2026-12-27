import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boxOf, cutStroke, emptyBox, eraserHits, growBox, keepInSight, loopHolds, MAX_SCALE, MIN_SCALE, pinch, toWorld, zoomAt,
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

test('pages stay on screen, centred when they fit across', () => {
  const margins = { top: 80, bottom: 100 };
  const keep = (x: number, y: number, scale = 1) => keepInSight({ scale, x, y }, { w: 800, h: 3000 }, { w: 1000, h: 700 }, margins);
  assert.deepEqual(keep(99999, 99999), { scale: 1, x: 100, y: 80 });
  assert.equal(keep(0, -99999).y, 700 - 3000 - 100);
  const zoomed = keep(-99999, 0, 2);
  assert.ok(zoomed.x + 1600 > 900 && zoomed.x + 1600 < 1000);
});

test('a short note cannot be scrolled away', () => {
  const v = keepInSight({ scale: 1, x: 0, y: -500 }, { w: 800, h: 300 }, { w: 1000, h: 900 }, { top: 80, bottom: 100 });
  assert.equal(v.y, 80);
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

test('partial erasing leaves both ends of a line', () => {
  const s = stroke([0, 0], [100, 0]);
  const parts = cutStroke(s, pt(50, -20), pt(50, 20), 5)!;
  assert.equal(parts.length, 2);
  const [left, right] = parts;
  assert.equal(left![0]!.x, 0);
  assert.ok(left!.at(-1)!.x > 42 && left!.at(-1)!.x <= 45, String(left!.at(-1)!.x));
  assert.ok(right![0]!.x >= 55 && right![0]!.x < 58);
  assert.equal(right!.at(-1)!.x, 100);
});

test('partial erasing removes a stroke it covers and reports a miss', () => {
  assert.deepEqual(cutStroke(stroke([10, 10], [12, 12]), pt(11, 11), pt(11, 11), 8), []);
  assert.deepEqual(cutStroke(stroke([10, 10]), pt(10, 10), pt(10, 10), 3), []);
  assert.equal(cutStroke(stroke([0, 0], [10, 0]), pt(50, 50), pt(60, 50), 5), null);
});

test('drawing around ink selects what is mostly inside', () => {
  const loop = [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)];
  const holds = (s: Stroke) => loopHolds(loop, boxOf(loop), s);
  assert.ok(holds(stroke([10, 10], [50, 50], [90, 90])));
  assert.ok(holds(stroke([10, 10], [50, 50], [70, 90], [110, 90])));
  assert.ok(!holds(stroke([90, 90], [150, 90], [200, 90])));
});
