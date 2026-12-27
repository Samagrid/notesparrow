import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pieces } from './pieces.ts';

async function cut(chunks: number[], size: number) {
  let next = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const length of chunks) controller.enqueue(Uint8Array.from({ length }, () => next++));
      controller.close();
    },
  });
  const out: number[][] = [];
  for await (const piece of pieces(stream, size)) out.push([...piece]);
  return out;
}

test('pieces keep every byte in order, whatever sizes arrive', async () => {
  assert.deepEqual(await cut([3, 1, 7, 0, 2], 5), [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9], [10, 11, 12]]);
  assert.deepEqual(await cut([10], 5), [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9]]);
  assert.deepEqual(await cut([], 5), []);
});
