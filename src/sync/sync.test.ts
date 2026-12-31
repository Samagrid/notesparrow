import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PAPER } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { addRange, covers, pack, unpack } from './batch.ts';
import { FakeDrive } from './fake-drive.ts';
import { Device, page, same, settle, type } from './test-device.ts';

test('a file of changes comes back as it was, and ranges join up', () => {
  const changes = [{ doc: 'library', change: new Uint8Array([1, 2, 3]) }, { doc: 'note:é', change: new Uint8Array() }];
  assert.deepEqual(unpack(pack(changes)), changes);
  const newer = pack([]);
  newer[5] = 2;
  assert.throws(() => unpack(newer), /newer version/);
  const ranges = [[5, 6], [1, 2], [3, 3], [9, 9], [6, 7]].reduce((r, [a, b]) => addRange(r, a!, b!), [] as [number, number][]);
  assert.deepEqual(ranges, [[1, 3], [5, 7], [9, 9]]);
  assert.ok(covers(ranges, 5, 6) && !covers(ranges, 3, 5) && !covers([], 1, 1));
});

test('a second device gets everything, and not a second empty notebook', async () => {
  const drive = new FakeDrive();
  const tablet = await Device.start('tablet', drive);
  const book = tablet.library.notebooks()[0]!.id;
  tablet.library.update(book, { name: 'Biology' });
  const note = await tablet.library.addNote(book, 'Cells', [page(), page()]);
  const [one] = (await tablet.note(note)).pages();
  await tablet.draw(one!.id);
  const doc = await tablet.page(one!.id);
  await type(doc, doc.addBox(10, 10, 200), 'Mitochondria');
  await tablet.connect();
  await tablet.sync();

  const pc = await Device.start('pc', drive);
  await pc.connect();
  await settle([pc, tablet]);
  assert.deepEqual(pc.library.notebooks().map((n) => n.name), ['Biology']);
  await same([tablet, pc]);
  assert.equal((await pc.storage.searchText(['mitoch'], 5))[0]!.item, note);
  assert.ok(pc.received.includes(one!.id));
});

test('both devices keep notes they had before syncing', async () => {
  const drive = new FakeDrive();
  const [a, b] = [await Device.start('a', drive), await Device.start('b', drive)];
  await a.library.addNote(a.library.notebooks()[0]!.id, 'From A', [page()]);
  await b.library.addNote(b.library.notebooks()[0]!.id, 'From B', [page()]);
  await a.connect();
  await b.connect();
  await settle([a, b]);
  await same([a, b]);
  assert.deepEqual(a.library.items.filter((i) => i.type === 'note').map((i) => i.name).sort(), ['From A', 'From B']);
  assert.equal(a.library.notebooks().length, 2);
});

/** Two devices with the same note of two pages, both up to date. */
async function pair() {
  const drive = new FakeDrive();
  const [a, b] = [await Device.start('a', drive), await Device.start('b', drive)];
  const book = a.library.notebooks()[0]!.id;
  const note = await a.library.addNote(book, 'Shared', [page(), page()]);
  await a.connect();
  await a.sync();
  await b.connect();
  await settle([a, b]);
  const pages = (await a.note(note)).pages().map((p) => p.id);
  return { drive, a, b, book, note, pages };
}

test('changes to the same page, note and text box all survive', async () => {
  const { a, b, book, note, pages } = await pair();
  const doc = await a.page(pages[0]!);
  const box = doc.addBox(10, 10, 200);
  await type(doc, box, 'start');
  await settle([a, b]);

  const open = await b.page(pages[0]!);
  const [s, t] = [await a.draw(pages[0]!), await b.draw(pages[0]!)];
  await type(doc, box, ' from A');
  await type(open, box, ' from B');
  a.library.update(note, { name: 'Renamed on A' });
  b.library.update(note, { changed: Date.now() + 5 });
  const folder = b.library.add({ type: 'folder', name: 'Moved here on B', parent: book });
  b.library.move(note, folder);
  await (await a.note(note)).settled();
  const [noteA, noteB] = [await a.note(note), await b.note(note)];
  noteA.set(pages, { paper: { ...DEFAULT_PAPER, style: 'grid' } });
  noteB.move(pages[1]!, -1);
  await noteA.settled();
  await noteB.settled();
  await settle([a, b]);
  await same([a, b]);
  // What is open on screen changes too, without opening it again.
  assert.deepEqual(open.strokes().map((x) => x.id).sort(), [s, t].sort());
  assert.match(open.typed(), /^start.*from A/);
  assert.match(open.typed(), /from B/);
  const item = a.library.get(note)!;
  assert.equal(item.name, 'Renamed on A');
  assert.equal(item.parent, folder);
  const after = (await a.note(note)).pages();
  assert.deepEqual(after.map((p) => p.id), [...pages].reverse());
  assert.ok(after.every((p) => p.paper.style === 'grid'));
});

for (const [first, second] of [['the one who deletes', 1], ['the one who writes', 0]] as const) {
  test(`a page deleted on one device and written on in another stays, when ${first} syncs first`, async () => {
    const { a, b, note, pages } = await pair();
    const s = await b.draw(pages[1]!);
    const noteA = await a.note(note);
    noteA.remove(pages[1]!);
    await noteA.settled();
    await settle(second ? [a, b] : [b, a]);
    await same([a, b]);
    assert.equal((await a.note(note)).pages().length, 2);
    assert.deepEqual((await PageDoc.open(pages[1]!, a.store)).strokes().map((x) => x.id), [s]);
    // The note that was open sees it as well.
    assert.equal(noteA.pages().length, 2);
    // Without anything new on it, a deleted page stays deleted, whatever else happens.
    noteA.remove(pages[1]!);
    await noteA.settled();
    await settle([a, b]);
    const noteB = await b.note(note);
    noteB.set([pages[0]!], { paper: { ...DEFAULT_PAPER, color: 'cream' } });
    await noteB.settled();
    await b.draw(pages[0]!);
    await settle([a, b]);
    await same([a, b]);
    assert.equal((await b.note(note)).pages().length, 1);
  });
}

test('notes put into a folder that is deleted elsewhere are recovered, and rings of folders are opened', async () => {
  const { a, b, book } = await pair();
  const x = a.library.add({ type: 'folder', name: 'X', parent: book });
  const y = a.library.add({ type: 'folder', name: 'Y', parent: book });
  const gone = a.library.add({ type: 'folder', name: 'Gone', parent: book });
  await a.library.settled();
  await settle([a, b]);
  a.library.move(x, y);
  b.library.move(y, x);
  const note = await b.library.addNote(gone, 'Late', [page()]);
  await b.library.settled();
  a.library.toTrash(gone);
  await a.library.destroy(gone);
  await settle([a, b]);
  await settle([a, b]);
  await same([a, b]);
  assert.deepEqual(a.library.path(note).map((f) => f.name), ['Recovered notes']);
  const top = [x, y].sort()[0]!;
  assert.equal(a.library.get(top)!.parent, null);
  assert.equal(a.library.path([x, y].find((id) => id !== top)!)[0]!.id, top);
});

test('PDFs are sent and fetched once, and go from everywhere when deleted for good', async () => {
  let time = 1e12;
  const { drive, a, b, book } = await pair();
  drive.now = () => time;
  const bytes = crypto.getRandomValues(new Uint8Array(60_000));
  // Bigger than one piece, to test uploads in pieces.
  const big = new Uint8Array(9 * 1024 * 1024).map((_, i) => bytes[i % 60_000]! ^ (i >> 16));
  const file = await a.storage.addFile(new Blob([big]));
  const pdf = await a.library.addNote(book, 'Scan', [{ ...page(), pdf: 1 }], undefined, file);
  await a.library.settled();
  let lost = 0;
  drive.fault = (method) => (method === 'PUT' && ++lost % 3 === 1 ? 'before' : method === 'PUT' && lost % 3 === 2 ? 'after' : null);
  await b.sync();
  await a.sync();
  await b.sync();
  assert.deepEqual(Buffer.compare(b.store.files.get(file)!, big), 0);
  const pdfs = () => drive.listed('ann').filter((f) => f.name.endsWith('.pdf'));
  assert.equal(pdfs().length, 1);
  assert.ok((await b.storage.getText(pdf)).length === 0);

  b.library.toTrash(pdf);
  await b.library.destroy(pdf);
  await settle([b, a]);
  assert.equal(a.store.files.size, 0);
  for (const d of [a, b]) assert.ok(!d.library.get(pdf));
  time += 6 * 60_000;
  await settle([a, b]);
  time += 11 * 60_000;
  await settle([a, b]);
  assert.equal(pdfs().length, 0);
});

test('a PDF in the trash is not sent or fetched until it is put back, and small PDFs go first', async () => {
  const { drive, a, b, book } = await pair();
  const add = async (name: string, size: number, parent = book) => {
    const bytes = new Uint8Array(size).map((_, i) => name.charCodeAt(0) ^ i ^ (i >> 9));
    const file = await a.storage.addFile(new Blob([bytes]));
    return { file, id: await a.library.addNote(parent, name, [{ ...page(), pdf: 1 }], undefined, file) };
  };
  const folder = a.library.add({ type: 'folder', name: 'Old', parent: book });
  const large = await add('large', 300_000);
  const small = await add('small', 1000);
  const thrown = await add('thrown', 2000);
  const inside = await add('inside', 3000, folder);
  a.library.toTrash(thrown.id);
  a.library.toTrash(folder);
  await a.library.settled();
  await settle([a, b]);
  const sent = () => drive.listed('ann').flatMap((f) => (f.name.endsWith('.pdf') ? [f.name.slice(0, -4)] : []));
  assert.deepEqual(sent(), [small.file, large.file]);
  assert.deepEqual([...b.store.files.keys()], [small.file, large.file]);
  for (const d of [a, b]) assert.equal(d.engine.missing.size + d.engine.unsent.size, 0);

  // Put back on the device that does not have the file.
  b.library.restore(thrown.id);
  a.library.restore(folder);
  await Promise.all([a.library.settled(), b.library.settled()]);
  await settle([b, a]);
  assert.deepEqual(new Set(sent()), new Set([small, large, thrown, inside].map((n) => n.file)));
  for (const n of [thrown, inside]) assert.deepEqual(b.store.files.get(n.file), a.store.files.get(n.file));
  await same([a, b]);

  // Moving it to the trash again does not take the file from the drive.
  a.library.toTrash(thrown.id);
  await a.library.settled();
  await settle([a, b]);
  assert.equal(sent().length, 4);
});

test('a picture on a page reaches the other device, and goes once its note is deleted for good', async () => {
  let time = 1e12;
  const { drive, a, b, book } = await pair();
  drive.now = () => time;
  const file = await a.storage.addFile(new Blob([new Uint8Array(5000).map((_, i) => i * 7)]));
  const note = await a.library.addNote(book, 'With a picture', [page()]);
  const copy = await a.library.addNote(book, 'With the same one', [page()]);
  for (const id of [note, copy]) {
    a.library.addPictureFile(id, file);
    const doc = await a.page((await a.note(id)).pages()[0]!.id);
    doc.addPicture({ x: 1, y: 2, w: 30, h: 40, file });
    await doc.settled();
  }
  await a.library.settled();
  await settle([a, b]);
  await same([a, b]);
  assert.deepEqual(b.store.files.get(file), a.store.files.get(file));
  const kept = () => drive.listed('ann').filter((f) => f.name.endsWith('.img')).length;
  assert.equal(kept(), 1);

  const wait = async () => {
    for (const minutes of [6, 11]) {
      time += minutes * 60_000;
      await settle([a, b]);
    }
  };
  // The other note still needs it.
  await b.library.destroy(note);
  await settle([b, a]);
  await wait();
  assert.deepEqual([a.store.files.size, b.store.files.size, kept()], [1, 1, 1]);
  await b.library.destroy(copy);
  await settle([b, a]);
  await wait();
  assert.deepEqual([a.store.files.size, b.store.files.size, kept()], [0, 0, 0]);
});

test('a big PDF arrives whole when pieces of it get lost on the way', async () => {
  const { drive, a, b, book } = await pair();
  const big = new Uint8Array(45 * 1024 * 1024 + 7).map((_, i) => i ^ (i >> 11) ^ (i >> 22));
  const file = await a.storage.addFile(new Blob([big]));
  await a.library.addNote(book, 'Big', [{ ...page(), pdf: 1 }], undefined, file);
  await a.library.settled();
  let asked = 0;
  drive.fault = (method, path) => ((method === 'PUT' || path.includes('alt=media')) && ++asked % 4 === 2 ? (asked % 8 === 2 ? 'before' : 'after') : null);
  await a.sync();
  await b.sync();
  assert.equal(Buffer.compare(b.store.files.get(file)!, big), 0);

  // When one piece cannot be had at all, the rest is not taken for the whole.
  await b.storage.removeFile(file);
  let pieces = 0;
  drive.fault = (_, path) => (path.includes('alt=media') && ++pieces > 6 ? 'busy' : null);
  await assert.rejects(b.sync());
  assert.ok(!b.store.files.has(file));
  drive.fault = () => null;
  await b.sync();
  assert.equal(Buffer.compare(b.store.files.get(file)!, big), 0);
});

test('a damaged file is noticed, and the rest still arrives', async () => {
  const { drive, a, b, pages } = await pair();
  const s = await a.draw(pages[0]!);
  await a.sync();
  const bad = drive.listed('ann').filter((f) => f.name.startsWith('notes-')).at(-1)!;
  bad.bytes[20]! ^= 1;
  const t = await a.draw(pages[1]!);
  await a.sync();
  const quiet = console.error;
  console.error = () => {};
  await b.sync();
  console.error = quiet;
  assert.ok((await b.page(pages[1]!)).ink.has(t) && !(await b.page(pages[0]!)).ink.has(s));
});

test('the drive stays tidy, and joined files are not read again', async () => {
  const { drive, a, b, pages } = await pair();
  for (let i = 0; i < 60; i++) {
    await a.draw(pages[i % 2]!);
    await a.sync();
    if (i % 5 === 0) await b.sync();
  }
  await settle([a, b]);
  await same([a, b]);
  const notes = drive.listed('ann').filter((f) => f.name.startsWith('notes-'));
  assert.ok(notes.length < 24, `${notes.length} files`);
  drive.requests = [];
  await a.engine.run();
  assert.deepEqual(drive.requests, ['GET /drive/v3/changes/startPageToken']);
});

test('a file that shows up late, joined with later ones by then, is still read', async () => {
  const { drive, a, b, pages } = await pair();
  const s = await a.draw(pages[0]!);
  await a.sync();
  const late = drive.listed('ann').at(-1)!;
  late.from = Infinity;
  await a.draw(pages[1]!);
  await a.sync();
  await b.sync();
  assert.ok(!(await b.page(pages[0]!)).ink.has(s));
  for (let i = 0; i < 10; i++) {
    await a.draw(pages[1]!);
    await a.sync();
  }
  assert.ok(late.deleted);
  await settle([b, a]);
  assert.ok((await b.page(pages[0]!)).ink.has(s));
  await same([a, b]);
});

test('if the folder is deleted, or one device is a copy of another, nothing is lost', async () => {
  const warn = console.warn;
  console.warn = () => {};
  const { drive, a, b, pages } = await pair();
  const s = await a.draw(pages[0]!);
  await a.sync();
  const [folder] = drive.listed('ann').filter((f) => f.mimeType.endsWith('.folder'));
  drive.delete('ann', folder!.id);
  await settle([a, b]);
  assert.ok((await b.page(pages[0]!)).ink.has(s));
  const c = await Device.start('new', drive);
  await c.connect();
  await settle([c, a, b]);
  await same([a, b, c]);

  // A backup of device a, put on another tablet.
  const twin = new Device('twin', drive);
  Object.assign(twin.store, structuredClone({ rows: a.store.rows, sending: a.store.sending, state: a.store.state, next: a.store.next, files: a.store.files }));
  await twin.start();
  const [t, u] = [await twin.draw(pages[0]!), await a.draw(pages[1]!)];
  await a.sync();
  await twin.sync();
  await a.sync();
  await settle([a, twin, b, c]);
  await same([a, b, c, twin]);
  assert.ok((await b.page(pages[0]!)).ink.has(t) && (await b.page(pages[1]!)).ink.has(u));
  console.warn = warn;
});

test('turning sync off and on again leaves one copy in the drive', async () => {
  const { drive, a, b, pages } = await pair();
  const size = () => drive.listed('ann').reduce((n, f) => n + f.bytes.length, 0);
  const before = size();
  const previous = await a.engine.disconnect();
  const s = await a.draw(pages[0]!);
  await a.sync();
  assert.equal(size(), before);
  await a.connect(previous);
  await settle([a, b]);
  await same([a, b]);
  assert.ok((await b.page(pages[0]!)).ink.has(s));
  assert.ok(size() < before * 2, `${before} became ${size()}`);
});

test('a full drive and an expired sign-in are reported, and sync goes on afterwards', async () => {
  const { drive, a, b, pages } = await pair();
  const s = await a.draw(pages[0]!);
  drive.room = 0;
  await assert.rejects(a.sync(), { trouble: 'full' });
  drive.room = Infinity;
  drive.expired.add('test-ann');
  await assert.rejects(a.sync(), { trouble: 'sign-in' });
  drive.expired.clear();
  await settle([a, b]);
  assert.ok((await b.page(pages[0]!)).ink.has(s));
});
