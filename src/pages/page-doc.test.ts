import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { addPoint, newStroke, type InkStroke } from '../ink/stroke.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import { PageDoc } from './page-doc.ts';
import { unsaved } from './saved-doc.ts';

const line = (y: number) => {
  const s = newStroke({ kind: 'fountain', color: '#1b2a4a', width: 2 });
  s.time = y;
  addPoint(s, { x: 0, y, p: 0.5 });
  addPoint(s, { x: 9, y, p: 0.5 });
  return s;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const ids = (page: PageDoc) => page.strokes().map((s) => s.id);
const add = (page: PageDoc, ...set: InkStroke[]) => page.change({ set, remove: [] });

test('drawing and erasing are still there after reopening', async () => {
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  const [a, b, c] = [line(1), line(2), line(3)];
  add(page, c);
  add(page, a);
  add(page, b);
  page.change({ set: [], remove: [b.id] });
  await settled();
  assert.deepEqual(ids(await PageDoc.open('p', store)), [a.id, c.id]);
  assert.deepEqual(ids(await PageDoc.open('other', store)), []);
});

test('each finished stroke is saved at once', async () => {
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  for (let i = 1; i <= 3; i++) {
    add(page, line(i));
    await settled();
    assert.equal(store.rows.length, i);
  }
});

test('a change made at the very moment saving ends is not forgotten', async () => {
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  for (let wait = 0; wait < 12; wait++) {
    add(page, line(wait * 2));
    for (let i = 0; i < wait; i++) await Promise.resolve();
    add(page, line(wait * 2 + 1));
    await settled();
  }
  assert.equal(ids(await PageDoc.open('p', store)).length, 24);
});

test('changes made while saving fails are kept and saved later', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  const reports: number[] = [];
  unsaved.listeners.add(() => reports.push(unsaved.docs.size));
  store.broken = true;
  add(page, line(1));
  await tick();
  add(page, line(2));
  await tick();
  assert.deepEqual(reports, [1]);
  assert.equal(store.rows.length, 0);
  store.broken = false;
  t.mock.timers.tick(3000);
  await tick();
  assert.deepEqual(reports, [1, 0]);
  assert.equal(ids(await PageDoc.open('p', store)).length, 2);
});

test('a page open twice keeps the changes from both', async () => {
  const store = new MemoryStorage();
  const start = await PageDoc.open('p', store);
  const old = line(1);
  add(start, old);
  await settled();
  const [one, two] = [await PageDoc.open('p', store), await PageDoc.open('p', store)];
  const [a, b] = [line(2), line(3)];
  add(one, a);
  two.change({ set: [b], remove: [old.id] });
  await settled();
  assert.deepEqual(ids(await PageDoc.open('p', store)), [a.id, b.id]);
});

test('a long history is joined into one change without losing anything', async () => {
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  while (store.rows.length <= 300) {
    add(page, line(store.rows.length));
    await page.settled();
  }
  const before = ids(page);
  const again = await PageDoc.open('p', store);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(ids(again), before);
  assert.deepEqual(ids(await PageDoc.open('p', store)), before);
});

test('typed text is kept, and given to search one line per paragraph', async () => {
  const store = new MemoryStorage();
  const page = await PageDoc.open('p', store);
  const id = page.addBox(10, 20, 300);
  const body = page.boxes()[0]!.body;
  for (const words of ['Cell wall', 'Nucleus']) {
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText(words)]);
    body.push([p]);
  }
  page.setBox(id, { x: 50 });
  await settled();
  const again = await PageDoc.open('p', store);
  assert.equal(again.boxes()[0]!.x, 50);
  assert.equal(again.typed(), 'Cell wall\nNucleus');
  again.removeBox(id);
  assert.ok(again.empty);
});
