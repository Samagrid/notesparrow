import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PAPER } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import { FakeDrive } from './fake-drive.ts';
import { Device, dice, page, same, settle, stroke, type } from './test-device.ts';

/*
 * Many devices, many mishaps. SYNC_ROUNDS sets how many rounds to run, and SYNC_SEED where to
 * start, so that several runs side by side can try different rounds.
 */

const rounds = Number(process.env.SYNC_ROUNDS ?? 8);
for (let seed = 1; seed <= rounds; seed++) {
  test(`four devices, offline and interrupted at random, end with the same notes (${seed})`, async () => {
    const roll = dice(Number(process.env.SYNC_SEED ?? 0) + seed);
    const quiet = { warn: console.warn };
    console.warn = () => {};
    let time = 1e12;
    const drive = new FakeDrive();
    drive.now = () => time;
    let calm = false;
    drive.lag = () => (calm ? 0 : roll(4) * 3000);
    drive.fault = () => (calm ? null : ([null, null, null, null, null, null, null, 'before', 'after', 'busy'] as const)[roll(10)]!);
    const devices: Device[] = [];
    for (const name of ['a', 'b', 'c', 'd']) devices.push(await Device.start(name, drive));

    /** Everything drawn, and which of it was erased on purpose. */
    const drawn = new Map<string, string>();
    const erased = new Set<string>();
    const destroyed = new Set<string>();
    const pick = <T>(all: T[]): T | undefined => all[roll(all.length)];

    const act = async (d: Device) => {
      const { library } = d;
      const items = library.items;
      const folders = items.filter((i) => i.type === 'folder');
      const notes = items.filter((i) => i.type === 'note' && !library.isTrashed(i.id));
      const folder = pick(folders);
      const note = pick(notes);
      const what = roll(20);
      if (what === 0) library.add({ type: 'folder', name: `F${roll(99)}`, parent: folder?.id ?? null, color: 'moss' });
      else if (what === 1 || !note) await library.addNote(folder?.id ?? library.add({ type: 'folder', name: 'N', parent: null }), `N${roll(99)}`, [page(), page()]);
      else if (what === 2) library.update(pick(items)!.id, { name: `R${roll(999)}` });
      else if (what === 3) library.move(pick(items)!.id, folder?.id ?? null);
      else if (what === 4) library.toTrash(pick(items)!.id);
      else if (what === 5) { const t = pick(library.trash()); if (t) library.restore(t.id); }
      else if (what === 6) {
        const t = pick(library.trash());
        if (t) {
          const before = library.items.map((i) => i.id);
          await library.destroy(t.id);
          for (const id of before) if (!library.get(id)) destroyed.add(id);
        }
      } else {
        const doc = await d.note(note.id);
        const at = pick(doc.pages());
        if (!at) doc.insert([page()]);
        else if (what === 7) doc.insert([page()], at.id);
        else if (what === 8 && doc.pages().length > 1) doc.remove(at.id);
        else if (what === 9) doc.move(at.id, roll(2) ? 1 : -1);
        else if (what === 10) doc.set([at.id], { paper: { ...DEFAULT_PAPER, color: 'blue' } });
        else {
          const p = await d.page(at.id);
          if (what === 11 && p.ink.size) {
            const s = pick([...p.ink.keys()])!;
            p.change({ set: [], remove: [s] });
            erased.add(s);
          } else if (what === 12) await type(p, p.addBox(roll(99), roll(99), 100), `word${roll(99)} `);
          else if (what === 13 && p.boxes().length) await type(p, pick(p.boxes())!.id, `more${roll(99)} `);
          else {
            const s = stroke();
            p.change({ set: [s], remove: [] });
            drawn.set(s.id, at.id);
          }
          await p.settled();
        }
        await doc.settled();
        library.touch(note.id);
      }
      await library.settled();
    };

    const connected = new Set<Device>();
    const sync = async (d: Device) => {
      if (!connected.has(d)) {
        await d.connect();
        connected.add(d);
      }
      await d.sync().catch((error) => { if (!error.trouble) throw error; });
    };
    for (let step = 0; step < 120; step++) {
      time += roll(5000);
      const d = pick(devices)!;
      const luck = roll(10);
      if (luck < 6) await act(d);
      else if (luck < 8) await sync(d);
      else if (luck < 9) await Promise.all([sync(d), sync(devices[(devices.indexOf(d) + 1) % 4]!)]);
      else {
        // Closed by force in the middle of syncing.
        void sync(d).catch(() => {});
        for (let i = roll(60); i > 0; i--) await new Promise(setImmediate);
        await d.start();
      }
    }
    calm = true;
    for (let i = 0; i < 3; i++) {
      time += 20 * 60_000;
      for (const d of devices) {
        await d.connect();
        await settle([d]);
      }
    }
    await same(devices);
    for (const d of devices) {
      assert.deepEqual((await d.storage.toSend(1)).changes, []);
      const pages = new Map<string, string>();
      for (const i of d.library.items) if (i.type === 'note') for (const p of (await d.note(i.id)).records.made.keys()) pages.set(p, i.id);
      // What was open all along shows the same as what is stored.
      for (const [id, doc] of d.open) {
        if (!pages.has(id)) continue; // its note was deleted for good
        assert.deepEqual(doc.strokes().map((x) => x.id).sort(), (await PageDoc.open(id, d.store)).strokes().map((x) => x.id).sort());
      }
      for (const [s, p] of drawn) {
        if (pages.has(p) && !erased.has(s)) assert.ok((await PageDoc.open(p, d.store)).ink.has(s), 'a stroke is lost');
      }
      // Nothing is out of reach: every item is in a notebook that exists.
      for (const i of d.library.items) {
        const top = d.library.path(i.id)[0] ?? i;
        assert.equal(top.parent, null, `${i.name} is out of reach`);
      }
    }
    assert.ok(drawn.size > 0, 'nothing was tried');
    console.warn = quiet.warn;
  });
}
