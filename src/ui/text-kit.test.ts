import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { PageDoc } from '../pages/page-doc.ts';
import { taggedOn } from '../pages/tags.ts';
import { templates } from '../pages/templates.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import { webAddress } from './outside.ts';
import { isKnown, tableOf, textSchema } from './text-kit.ts';

const words = (text: string, ...marks: object[]) => ({ type: 'text', text, ...(marks.length && { marks }) });
const line = (attrs: object, ...content: object[]) => ({ type: 'paragraph', attrs: { align: null, indent: null, tag: null, ...attrs }, content });

async function pageWith(...content: object[]): Promise<{ page: PageDoc; body: Y.XmlFragment }> {
  const page = await PageDoc.open('p', new MemoryStorage());
  page.addBox(10, 10, 300);
  const [{ body }] = page.boxes() as [{ body: Y.XmlFragment }];
  prosemirrorJSONToYXmlFragment(textSchema, { type: 'doc', content }, body);
  return { page, body };
}

test('formatting is the same after another device has received it', async () => {
  const content = [
    line({ align: 'center', indent: 2, tag: 'idea' },
      words('big', { type: 'textStyle', attrs: { color: '#c2333b', size: 48, font: 'serif' } }),
      words('marked', { type: 'highlight', attrs: { color: '#c5f0a4' } }),
      words('2', { type: 'superscript' })),
    { type: 'heading', attrs: { level: 3, align: null, indent: null, tag: null }, content: [words('Heading')] },
    tableOf(2, 3),
    { type: 'codeBlock', attrs: { language: null }, content: [words('a = 1\n  b')] },
  ];
  const { page, body } = await pageWith(...content);
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(page.doc));
  const there = [...other.getMap<Y.Map<unknown>>('texts').values()][0]!.get('body') as Y.XmlFragment;
  const read = textSchema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(there));
  read.check();
  assert.ok(read.eq(textSchema.nodeFromJSON({ type: 'doc', content })));
  assert.ok(isKnown(body) && isKnown(there));
});

test('text from a newer version of the app is noticed', async () => {
  const { body } = await pageWith(line({}, words('fine')));
  assert.ok(isKnown(body));
  const text = (body.get(0) as Y.XmlElement).get(0) as Y.XmlText;
  text.format(0, 2, { sparkle: {} });
  assert.ok(!isKnown(body));
  text.format(0, 2, { sparkle: null });
  assert.ok(isKnown(body));
  body.push([new Y.XmlElement('hologram')]);
  assert.ok(!isKnown(body));
});

test('tagged lines and things to do are found, also in lists and tables', async () => {
  const task = (checked: boolean, ...content: object[]) => ({ type: 'taskItem', attrs: { checked }, content });
  const { page } = await pageWith(
    line({ tag: 'question' }, words('Why?')),
    line({ tag: 'important' }),
    { type: 'taskList', content: [
      task(true, line({}, words('Buy ink'))),
      task(false, line({}, words('Pack')), { type: 'taskList', content: [task(false, line({}, words('Pens')))] }),
      task(false, line({})),
    ] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [line({ tag: 'phone' }, words('01234'))] }] }] },
  );
  assert.deepEqual(taggedOn(page), [
    { tag: 'question', text: 'Why?', done: false },
    { tag: 'todo', text: 'Buy ink', done: true },
    { tag: 'todo', text: 'Pack', done: false },
    { tag: 'todo', text: 'Pens', done: false },
    { tag: 'phone', text: '01234', done: false },
  ]);
});

test('every template is made of things the editor knows', () => {
  for (const { boxes } of templates('1 January')) {
    for (const { content } of boxes) textSchema.nodeFromJSON({ type: 'doc', content }).check();
  }
});

test('typed web addresses are made complete, and anything else is turned down', () => {
  assert.equal(webAddress(' example.com/a '), 'https://example.com/a');
  assert.equal(webAddress('http://example.com'), 'http://example.com/');
  assert.equal(webAddress('someone@example.com'), 'mailto:someone@example.com');
  for (const bad of ['', 'two words', 'word', 'javascript:alert(1)', 'file:///C:/a.exe']) assert.equal(webAddress(bad), null, bad);
});
