import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { textLines } from './outline.ts';

const el = (name: string, attrs: Record<string, unknown>, ...children: (Y.XmlElement | string)[]) => {
  const e = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string);
  e.insert(0, children.map((c) => (typeof c === 'string' ? new Y.XmlText(c) : c)));
  return e;
};
const p = (text: string) => el('paragraph', {}, text);

test('typed text becomes lines that keep their kind', () => {
  const body = new Y.Doc().getXmlFragment('body');
  body.insert(0, [
    el('heading', { level: 2 }, 'Plan'),
    p('Some words'),
    el('taskList', {}, el('taskItem', { checked: true }, p('Done')), el('taskItem', { checked: false }, p('Not yet'), el('bulletList', {}, el('listItem', {}, p('Inside'))))),
    el('table', {}, el('tableRow', {}, el('tableHeader', {}, p('A')), el('tableCell', {}, p('B')))),
    p(''),
  ]);
  assert.deepEqual(textLines(body), [
    { text: 'Plan', heading: 2, depth: 0 },
    { text: 'Some words', heading: 0, depth: 0 },
    { text: 'Done', heading: 0, depth: 1, mark: 'done' },
    { text: 'Not yet', heading: 0, depth: 1, mark: 'todo' },
    { text: 'Inside', heading: 0, depth: 2, mark: 'bullet' },
    { text: '', heading: 0, depth: 0, cells: ['A', 'B'] },
    { text: '', heading: 0, depth: 0 },
  ]);
});
