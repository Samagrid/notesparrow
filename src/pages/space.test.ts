import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPoint, newStroke } from '../ink/stroke.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import { PageDoc } from './page-doc.ts';
import { makeSpace } from './space.ts';

const SIZE = { w: 794, h: 1123 };

async function filled(): Promise<PageDoc> {
  const page = await PageDoc.open('p', new MemoryStorage());
  for (const y of [100, 500]) {
    const s = newStroke({ kind: 'ballpoint', color: '#000000', width: 2 });
    addPoint(s, { x: 10, y, p: 0.5 });
    page.change({ set: [s], remove: [] });
    page.addBox(50, y, 300);
    page.addPicture({ x: 400, y, w: 100, h: 50, file: 'f' });
  }
  return page;
}
const heights = (page: PageDoc) => [
  page.strokes().map((s) => s.points[0]!.y), page.boxes().map((b) => b.y), page.pictures().map((p) => p.y),
].map((all) => all.sort((a, b) => a - b));

test('making space moves everything below, and nothing above', async () => {
  const page = await filled();
  assert.equal(makeSpace(page, SIZE, 300, 47.5, null), 47.5);
  assert.deepEqual(heights(page), Array(3).fill([100, 547.5]));
  makeSpace(page, SIZE, 300, -47.5, null);
  assert.deepEqual(heights(page), Array(3).fill([100, 500]));
});

test('on lined paper it moves by whole lines, and never off the page', async () => {
  const page = await filled();
  assert.equal(makeSpace(page, SIZE, 300, 70, 32), 64);
  assert.equal(makeSpace(page, SIZE, 300, 5000, 32) % 32, 0);
  for (const p of page.pictures()) assert.ok(p.y + p.h <= SIZE.h);
  assert.equal(makeSpace(page, SIZE, 300, 32, 32), 0);
  assert.equal(makeSpace(page, SIZE, 1100, 32, 32), 0);
  makeSpace(page, SIZE, 0, -5000, null);
  assert.ok(Math.min(...heights(page).flat()) >= 0);
});
