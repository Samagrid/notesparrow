import { Extension, getSchema, Mark, mergeAttributes, Node, type Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { Command } from '@tiptap/pm/state';
import {
  addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, goToNextCell,
  isInTable, tableEditing, toggleHeaderRow,
} from '@tiptap/pm/tables';
import StarterKit from '@tiptap/starter-kit';
import * as Y from 'yjs';
import { inkOnDark, markerOnDark } from '../ink/shade.ts';
import { TAGS, type Tag } from '../pages/tags.ts';

/** Fonts that every device has, apart from the app's own. */
export const FONTS = [
  { id: null, name: 'Standard', family: 'inherit' },
  { id: 'serif', name: 'Book', family: 'Georgia, "Noto Serif", serif' },
  { id: 'mono', name: 'Typewriter', family: 'Consolas, "Droid Sans Mono", ui-monospace, monospace' },
  { id: 'hand', name: 'Handwriting', family: '"Segoe Print", "Dancing Script", cursive' },
] as const;
export const SIZES = [12, 14, 16, 18, 21, 24, 28, 36, 48, 64];
export const USUAL_SIZE = 18;
const MAX_INDENT = 8;

/** Reads #abc123 and rgb(1, 2, 3), which is how browsers write colours down. */
function toHex(color: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  const parts = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(color);
  if (!parts || parts[4] === '0') return null;
  return `#${[1, 2, 3].map((i) => (+parts[i]!).toString(16).padStart(2, '0')).join('')}`;
}

/** From 0 for black to 1 for white. */
function lightness(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.21 * r + 0.72 * g + 0.07 * b;
}

/** A colour from pasted text, unless it would be hard to read on paper or is just black. */
function pastedInk(color: string): string | null {
  const hex = toHex(color);
  return hex && lightness(hex) > 0.02 && lightness(hex) < 0.6 ? hex : null;
}

function pastedSize(size: string): number | null {
  const [, n, unit] = /^([\d.]+)(px|pt)$/.exec(size) ?? [];
  if (!n) return null;
  const px = +n * (unit === 'pt' ? 4 / 3 : 1);
  const nearest = SIZES.reduce((a, b) => (Math.abs(b - px) < Math.abs(a - px) ? b : a));
  // Ordinary text elsewhere is a little smaller than here, and should simply look ordinary.
  return nearest >= 14 && nearest <= USUAL_SIZE ? null : nearest;
}

const TextStyle = Mark.create({
  name: 'textStyle',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.dataset.color ?? pastedInk(el.style.color),
        renderHTML: ({ color }) => (color ? { 'data-color': color, style: `color:${color};--on-dark:${inkOnDark(color)}` } : {}),
      },
      size: {
        default: null,
        parseHTML: (el) => (el.dataset.size ? +el.dataset.size : pastedSize(el.style.fontSize)),
        renderHTML: ({ size }) => (size ? { 'data-size': size, style: `font-size:${size}px` } : {}),
      },
      font: {
        default: null,
        parseHTML: (el) => el.dataset.font ?? null,
        renderHTML: ({ font }) => {
          const family = FONTS.find((f) => f.id === font)?.family;
          return font && family ? { 'data-font': font, style: `font-family:${family}` } : {};
        },
      },
    };
  },
  parseHTML: () => [{
    tag: 'span',
    getAttrs: (el) => (el.dataset.color || el.dataset.size || el.dataset.font || pastedInk(el.style.color) || pastedSize(el.style.fontSize) ? {} : false),
  }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});

const Highlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return {
      color: {
        default: '#ffe169',
        parseHTML: (el) => {
          const hex = el.dataset.color ?? toHex(el.style.backgroundColor);
          // Text is dark, so what is behind it has to be light.
          return hex && lightness(hex) > 0.6 ? hex : '#ffe169';
        },
        renderHTML: ({ color }) => ({ 'data-color': color, style: `background-color:${color};--on-dark:${markerOnDark(color)}` }),
      },
    };
  },
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
});

const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
  addKeyboardShortcuts() { return { 'Mod-,': () => this.editor.commands.toggleMark(this.name) }; },
});

const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: () => ['sup', 0],
  addKeyboardShortcuts() { return { 'Mod-.': () => this.editor.commands.toggleMark(this.name) }; },
});

/** Where a paragraph stands, and its tag. */
const Blocks = Extension.create({
  name: 'blocks',
  // After lists, which have their own use for Tab.
  priority: 50,
  addGlobalAttributes: () => [{
    types: ['paragraph', 'heading'],
    attributes: {
      align: {
        default: null,
        parseHTML: (el) => (el.style.textAlign === 'center' || el.style.textAlign === 'right' ? el.style.textAlign : null),
        renderHTML: ({ align }) => (align ? { style: `text-align:${align}` } : {}),
      },
      indent: {
        default: null,
        parseHTML: (el) => Math.min(MAX_INDENT, +(el.dataset.indent ?? 0)) || null,
        renderHTML: ({ indent }) => (indent ? { 'data-indent': indent, style: `--indent:${indent}` } : {}),
      },
      tag: {
        default: null,
        // A new paragraph after a tagged one is a new thought.
        keepOnSplit: false,
        parseHTML: (el) => TAGS.find((t) => t.id === el.dataset.tag)?.id ?? null,
        renderHTML: ({ tag }) => (tag ? { 'data-tag': tag } : {}),
      },
    },
  }],
  addKeyboardShortcuts() {
    const { editor } = this;
    const cell = (by: 1 | -1) => goToNextCell(by)(editor.state, editor.view.dispatch);
    return {
      Tab: () => {
        if (!isInTable(editor.state)) indentBy(editor, 1);
        else if (!cell(1) && addRowAfter(editor.state, editor.view.dispatch)) cell(1);
        return true; // Tab never leaves the text
      },
      'Shift-Tab': () => {
        if (!isInTable(editor.state)) indentBy(editor, -1);
        else cell(-1);
        return true;
      },
      'Mod-1': () => editor.commands.toggleTaskList(),
      ...Object.fromEntries(TAGS.map(({ id }, i) => [`Mod-${i + 2}`, () => { toggleTag(editor, id); return true; }])),
    };
  },
});

/** What the table commands need to know about each kind of node. */
const ROLES: Record<string, string> = { table: 'table', tableRow: 'row', tableCell: 'cell', tableHeader: 'header_cell' };

const Table = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,
  extendNodeSchema: (extension) => (ROLES[extension.name] ? { tableRole: ROLES[extension.name] } : {}),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['table', ['tbody', 0]],
  addProseMirrorPlugins: () => [tableEditing()],
});

const TableRow = Node.create({
  name: 'tableRow',
  content: '(tableCell | tableHeader)+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
});

const cellNode = (name: string, tag: 'td' | 'th') => Node.create({
  name,
  content: 'block+',
  isolating: true,
  addAttributes() {
    const span = (attribute: 'colspan' | 'rowspan') => ({
      default: 1,
      parseHTML: (el: HTMLElement) => Math.max(1, +(el.getAttribute(attribute) ?? 1) || 1),
      renderHTML: (attrs: Record<string, unknown>) => (attrs[attribute] === 1 ? {} : { [attribute]: attrs[attribute] }),
    });
    return { colspan: span('colspan'), rowspan: span('rowspan'), colwidth: { default: null, parseHTML: () => null, renderHTML: () => ({}) } };
  },
  parseHTML: () => [{ tag }],
  renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes), 0],
});

const isWeb = (uri: string) => /^(https?:\/\/|mailto:)\S+$/i.test(uri);

/** Everything typed text can contain. Links lead to pages in the app, to websites and to email addresses. */
export const TEXT_KIT = [
  StarterKit.configure({
    undoRedo: false,
    heading: { levels: [1, 2, 3] },
    link: {
      autolink: true, linkOnPaste: true, openOnClick: false, defaultProtocol: 'https',
      shouldAutoLink: (url) => /^(https?:\/\/|www\.)/i.test(url),
      // While typing, this is also asked about addresses that do not have their https:// yet.
      isAllowedUri: (uri) => uri.startsWith('#/note/') || isWeb(uri) || /^www\.\S+$/i.test(uri),
      HTMLAttributes: { target: null, rel: null },
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TextStyle, Highlight, Subscript, Superscript, Blocks,
  Table, TableRow, cellNode('tableCell', 'td'), cellNode('tableHeader', 'th'),
];

export const textSchema = getSchema(TEXT_KIT);

/**
 * The text editor deletes whatever it does not know. So text from a newer version of the app must
 * not get into it, or that part would be lost on every device.
 */
export function isKnown(node: Y.XmlFragment | Y.XmlElement): boolean {
  return node.toArray().every((child) => {
    if (child instanceof Y.XmlText) {
      return child.toDelta().every((d: { attributes?: object }) => (
        Object.keys(d.attributes ?? {}).every((mark) => textSchema.marks[mark.replace(/--.*$/, '')])));
    }
    return child instanceof Y.XmlElement && !!textSchema.nodes[child.nodeName] && isKnown(child);
  });
}

// ---------------------------------------------------------------- what the buttons do

/** Change some of the colour, size and font. Null goes back to the usual one. */
export function setStyle(editor: Editor, change: { color?: string | null; size?: number | null; font?: string | null }): void {
  editor.chain().focus().setMark('textStyle', change).command(({ tr }) => {
    const type = tr.doc.type.schema.marks.textStyle!;
    const plain = (attrs: Record<string, unknown>) => Object.values(attrs).every((v) => v === null);
    if (tr.selection.empty) {
      const now = tr.storedMarks?.find((m) => m.type === type);
      if (now && plain(now.attrs)) tr.removeStoredMark(type);
      return true;
    }
    tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, at) => {
      const mark = type.isInSet(node.marks);
      if (mark && plain(mark.attrs)) tr.removeMark(at, at + node.nodeSize, mark);
    });
    return true;
  }).run();
}

const isLine = (node: PmNode) => node.type.name === 'paragraph' || node.type.name === 'heading';

/** Change the paragraphs that the selection touches. */
function setBlocks(editor: Editor, change: (attrs: Record<string, any>) => Record<string, unknown>): void {
  editor.chain().focus().command(({ tr }) => {
    tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, at) => {
      if (isLine(node)) tr.setNodeMarkup(at, undefined, { ...node.attrs, ...change(node.attrs) });
    });
    return true;
  }).run();
}

export const setAlign = (editor: Editor, align: 'center' | 'right' | null) => setBlocks(editor, () => ({ align }));

export function toggleTag(editor: Editor, tag: Tag): void {
  const on = editor.isActive({ tag });
  setBlocks(editor, () => ({ tag: on ? null : tag }));
}

export function indentBy(editor: Editor, by: 1 | -1): void {
  const item = editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null;
  if (item) {
    if (by > 0) editor.chain().focus().sinkListItem(item).run();
    else editor.chain().focus().liftListItem(item).run();
  } else setBlocks(editor, ({ indent }) => ({ indent: Math.min(MAX_INDENT, Math.max(0, (indent ?? 0) + by)) || null }));
}

/** Back to ordinary text. Links and lists stay. Without a selection it is the whole paragraph. */
export function clearFormatting(editor: Editor): void {
  editor.chain().focus().command(({ tr }) => {
    const { $from, $to, empty } = tr.selection;
    const [from, to] = empty ? [$from.start(), $from.end()] : [$from.pos, $to.pos];
    for (const mark of Object.values(tr.doc.type.schema.marks)) {
      if (mark.name === 'link') continue;
      tr.removeMark(from, to, mark);
      tr.removeStoredMark(mark);
    }
    tr.doc.nodesBetween(from, to, (node, at) => {
      if (isLine(node)) tr.setNodeMarkup(at, tr.doc.type.schema.nodes.paragraph, { tag: node.attrs.tag });
    });
    return true;
  }).run();
}

/** Formatting picked up from one place, to put on another, which may be in another text box. */
export type Picked = { type: string; attrs: Record<string, unknown> }[];

export function pickFormat(editor: Editor): Picked {
  const { state } = editor;
  const { $from, empty } = state.selection;
  const marks = empty ? state.storedMarks ?? $from.marks() : $from.marksAcross(state.selection.$to) ?? $from.marks();
  return marks.filter((m) => m.type.name !== 'link').map((m) => ({ type: m.type.name, attrs: m.attrs }));
}

/** Put it on the selection, or on the word at the cursor. */
export function paintFormat(editor: Editor, picked: Picked): void {
  editor.chain().focus().command(({ tr, state }) => {
    let { from, to } = tr.selection;
    if (tr.selection.empty) {
      const { $from } = tr.selection;
      const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, ' ');
      const at = $from.parentOffset;
      from = $from.start() + at - /\S*$/.exec(text.slice(0, at))![0].length;
      to = $from.start() + at + /^\S*/.exec(text.slice(at))![0].length;
    }
    if (from === to) return true;
    for (const mark of Object.values(state.schema.marks)) if (mark.name !== 'link') tr.removeMark(from, to, mark);
    for (const { type, attrs } of picked) tr.addMark(from, to, state.schema.marks[type]!.create(attrs));
    return true;
  }).run();
}

export const TABLE_ACTIONS = {
  'Row above': addRowBefore, 'Row below': addRowAfter, 'Column on the left': addColumnBefore, 'Column on the right': addColumnAfter,
  'Heading row': toggleHeaderRow, 'Delete row': deleteRow, 'Delete column': deleteColumn, 'Delete table': deleteTable,
} satisfies Record<string, Command>;

export const inTable = (editor: Editor) => isInTable(editor.state);
export const onTable = (editor: Editor, action: Command) =>
  editor.chain().focus().command(({ state, dispatch }) => action(state, dispatch as never)).run();

export const tableOf = (rows: number, columns: number) => ({
  type: 'table',
  content: Array.from({ length: rows }, () => ({
    type: 'tableRow',
    content: Array.from({ length: columns }, () => ({ type: 'tableCell', content: [{ type: 'paragraph' }] })),
  })),
});

/** An empty table is still something to see, although it has no words. */
export function isBlank(editor: Editor): boolean {
  let table = false;
  editor.state.doc.descendants((node) => { table ||= node.type.name === 'table'; });
  return !table && editor.isEmpty;
}

/** Put the cursor in the first cell of the first table after a place in the text. */
export function toFirstCell(editor: Editor, after = 0): void {
  let table = -1;
  editor.state.doc.descendants((node, at) => {
    if (table < 0 && node.type.name === 'table' && at + node.nodeSize > after) table = at;
    return table < 0;
  });
  // Past the starts of the table, its first row, that row's first cell and the paragraph in it.
  if (table >= 0) editor.commands.focus(table + 4);
}

export function insertTable(editor: Editor, rows: number, columns: number): void {
  const { from } = editor.state.selection;
  editor.chain().focus().insertContent(tableOf(rows, columns)).run();
  toFirstCell(editor, from);
}
