import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPoint, newStroke } from '../ink/stroke.ts';
import { DEFAULT_PAPER, newPage, NoteDoc } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { Session } from '../pages/session.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import { Library } from './library.ts';

const stroke = () => {
  const s = newStroke({ kind: 'ballpoint', color: '#000000', width: 2 });
  addPoint(s, { x: 1, y: 1, p: 0.5 });
  return s;
};
const page = () => newPage(DEFAULT_PAPER, 'a4');

test('the first start keeps the page written before there were notebooks', async () => {
  const store = new MemoryStorage();
  const old = await PageDoc.open('first-page', store);
  const s = stroke();
  old.change({ set: [s], remove: [] });
  await old.settled();
  const library = await Library.open(store);
  const [notebook] = library.notebooks();
  const [note] = library.inside(notebook!.id);
  assert.equal(note!.name, 'First page');
  const [first] = (await NoteDoc.open(note!.id, store)).pages();
  assert.equal((await PageDoc.open(first!.id, store)).strokes()[0]!.id, s.id);
  await library.settled();
  assert.equal((await Library.open(store)).items.length, 2);
});

test('folders nest, move and never end up inside themselves', async () => {
  const library = await Library.open(new MemoryStorage());
  const book = library.notebooks()[0]!.id;
  const a = library.add({ type: 'folder', name: 'A', parent: book });
  const b = library.add({ type: 'folder', name: 'B', parent: a });
  const note = await library.addNote(b, 'Note', [page()]);
  assert.deepEqual(library.path(note).map((f) => f.name), ['My notebook', 'A', 'B']);
  library.move(a, b);
  assert.equal(library.get(a)!.parent, book);
  library.move(note, null);
  assert.equal(library.get(note)!.parent, b);
  library.move(b, null);
  assert.deepEqual(library.notebooks().map((n) => n.name), ['B', 'My notebook']);
});

test('trash hides what is inside, restores it, and deletes for good only when asked', async () => {
  const store = new MemoryStorage();
  const library = await Library.open(store);
  const book = library.notebooks()[0]!.id;
  const folder = library.add({ type: 'folder', name: 'F', parent: book });
  const [file, other] = [await store.addFile(new Blob(['x'])), await store.addFile(new Blob(['y']))];
  const pdf = await library.addNote(folder, 'PDF', [{ ...page(), pdf: 1 }], undefined, file);
  await library.addNote(folder, 'Shared', [{ ...page(), pdf: 1 }], undefined, other);
  const kept = await library.addNote(book, 'Same file', [{ ...page(), pdf: 1 }], undefined, other);
  await store.setText([{ item: pdf, page: 'p', source: 'pdf', text: 'words' }]);
  const [first] = (await NoteDoc.open(pdf, store)).pages();
  const ink = await PageDoc.open(first!.id, store);
  ink.change({ set: [stroke()], remove: [] });
  await ink.settled();

  library.toTrash(folder);
  assert.ok(library.isTrashed(pdf));
  library.restore(folder);
  assert.ok(!library.isTrashed(pdf));
  library.toTrash(folder);
  await library.destroy(folder);
  await library.settled();
  const again = await Library.open(store);
  assert.deepEqual(again.items.map((i) => i.id).sort(), [book, kept].sort());
  assert.deepEqual([...store.files.keys()], [other]);
  assert.equal(store.text.size, 0);
  assert.equal((await store.load(first!.id)).changes.length, 0);
});

test('undo goes back through ink, text and pages in the order they were made', async () => {
  const store = new MemoryStorage();
  const library = await Library.open(store);
  const id = await library.addNote(library.notebooks()[0]!.id, 'N', [page(), page()]);
  const session = await Session.open(id, library, store);
  const [one, two] = session.note.pages();
  const [a, b] = [await session.page(one!.id), await session.page(two!.id)];
  const s = stroke();
  session.changeInk([{ page: one!.id, change: { set: [s], remove: [] } }]);
  session.changeInk([
    { page: one!.id, change: { set: [], remove: [s.id] } },
    { page: two!.id, change: { set: [s], remove: [] } },
  ]);
  session.history.step(() => session.note.insert([page()], one!.id));
  assert.deepEqual(session.note.pages().map((p) => [one!.id, two!.id].indexOf(p.id)), [0, -1, 1]);
  const state = () => [a.ink.size, b.ink.size, session.note.pages().length];
  assert.deepEqual(state(), [0, 1, 3]);
  session.history.undo();
  assert.deepEqual(state(), [0, 1, 2]);
  session.history.undo();
  assert.deepEqual(state(), [1, 0, 2]);
  session.history.undo();
  assert.deepEqual(state(), [0, 0, 2]);
  assert.ok(!session.history.canUndo);
  session.history.redo();
  session.history.redo();
  assert.deepEqual(state(), [0, 1, 2]);
});

test('pages move one place at a time', async () => {
  const store = new MemoryStorage();
  const note = await NoteDoc.open('n', store);
  const ids = note.insert([page(), page(), page(), page()]);
  const order = () => note.pages().map((p) => ids.indexOf(p.id));
  note.move(ids[0]!, 1);
  assert.deepEqual(order(), [1, 0, 2, 3]);
  note.move(ids[3]!, -1);
  assert.deepEqual(order(), [1, 0, 3, 2]);
  note.move(ids[1]!, -1);
  assert.deepEqual(order(), [1, 0, 3, 2]);
  note.move(ids[0]!, 1);
  note.move(ids[0]!, 1);
  assert.deepEqual(order(), [1, 3, 2, 0]);
});
