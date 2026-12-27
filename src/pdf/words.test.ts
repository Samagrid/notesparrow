import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxesOf, joinRuns, places } from './words.ts';

const run = (str: string, x: number, hasEOL = false) => ({ str, transform: [10, 0, 0, 10, x, 700], width: str.length * 5, height: 10, hasEOL });
// An upright page of 800 PDF units, at 96 units to an inch.
const upright = [4 / 3, 0, 0, -4 / 3, 0, 800 * 4 / 3];

test('finds words whatever their case, and across look-alike letters', () => {
  assert.deepEqual(places('The ﬁnal Final', ['final']), [[4, 8], [9, 14]]);
  assert.deepEqual(places('none here', ['cell']), []);
});

test('a word split over two runs gets a box in each', () => {
  const page = joinRuns([run('photo', 100), run('synthesis', 125, true), { type: 'beginMarkedContent' }, run('next', 100)]);
  assert.equal(page.text, 'photosynthesis\nnext');
  const boxes = boxesOf(page, ['tosyn'], upright);
  assert.equal(boxes.length, 2);
  assert.ok(Math.abs(boxes[0]!.x0 - 115 * 4 / 3) < 0.01 && Math.abs(boxes[0]!.x1 - 125 * 4 / 3) < 0.01);
  assert.ok(boxes[0]!.y0 < boxes[0]!.y1 && boxes[0]!.y1 < 140);
});

test('boxes follow words on a page that is turned', () => {
  // Turned a quarter: across in the file is down on the page.
  const [box] = boxesOf(joinRuns([run('word', 100)]), ['word'], [0, 4 / 3, 4 / 3, 0, 0, 0]);
  assert.ok(box!.y1 - box!.y0 > box!.x1 - box!.x0);
});
