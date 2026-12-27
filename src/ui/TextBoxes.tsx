import Collaboration from '@tiptap/extension-collaboration';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold, Heading1, Heading2, Italic, Link2, List, ListChecks, ListOrdered, Trash2, Underline,
} from 'lucide-react';
import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import type { PageView } from '../ink/page-view.ts';
import type { History } from '../pages/history.ts';
import type { Page } from '../pages/note-doc.ts';
import type { TextBox } from '../pages/page-doc.ts';
import { PAPER_GAPS, type Paper } from '../pages/paper.ts';
import type { Session } from '../pages/session.ts';

/** Everything typed text can contain. Links only lead to pages in the app. */
export const TEXT_KIT = [
  StarterKit.configure({
    undoRedo: false,
    codeBlock: false,
    heading: { levels: [1, 2] },
    link: {
      autolink: false, linkOnPaste: false, openOnClick: false,
      isAllowedUri: (uri) => uri.startsWith('#/note/'),
      HTMLAttributes: { target: null, rel: null },
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
];

const PDF_LINE = 26;
export const lineOf = (page: Page) => (page.pdf ? PDF_LINE : PAPER_GAPS[page.paper.gap].size);
const lined = (paper: Paper) => paper.style === 'ruled' || paper.style === 'grid' || paper.style === 'cornell';

/** Move a text box so that its words stand on the paper's lines. */
export function onLines(page: Page, y: number): number {
  if (page.pdf || !lined(page.paper)) return y;
  const line = lineOf(page);
  const base = line / 2 + 10; // from the top of a box to just under its first line of words
  return Math.max(line, Math.round((y + base) / line) * line) - base;
}

export interface Focused { page: string; id: string; editor: Editor }

interface Shared {
  session: Session;
  editable: boolean;
  /** What to put in boxes made just now, which also get the cursor. */
  fresh: Map<string, JSONContent | null>;
  /** True while a dialog has taken the cursor away for a moment. */
  paused: { current: boolean };
  onFocus: (focused: Focused | null) => void;
}

export function TextBoxes({ view, page, ...shared }: Shared & { view: PageView; page: Page }) {
  const doc = shared.session.pages.get(page.id);
  const place = view.place(page.id);
  if (!doc || !place) return null;
  return (
    <div className="page-text" style={{ left: place.x, top: place.y, '--line': `${lineOf(page)}px` } as CSSProperties}>
      {doc.boxes().map((box) => <Box key={box.id} box={box} page={page} view={view} {...shared} />)}
    </div>
  );
}

function Box({ box, page, view, session, editable, fresh, paused, onFocus }: Shared & { view: PageView; box: TextBox; page: Page }) {
  const frame = useRef<HTMLDivElement>(null);
  const doc = session.pages.get(page.id)!;
  const editor = useEditor({
    extensions: [...TEXT_KIT, Collaboration.configure({ fragment: box.body })],
    editable,
    editorProps: { attributes: { 'aria-label': 'Typed text', spellcheck: 'true' } },
    onFocus: ({ editor }) => onFocus({ page: page.id, id: box.id, editor }),
    onBlur: ({ editor }) => {
      if (paused.current) return;
      onFocus(null);
      // An empty box would be invisible, so it does not stay.
      if (editor.isEmpty && doc.texts.has(box.id)) setTimeout(() => session.history.step(() => doc.removeBox(box.id)));
    },
  }, [box.body]);

  useEffect(() => { editor?.setEditable(editable, false); }, [editor, editable]);
  useEffect(() => {
    if (!editor || !fresh.has(box.id)) return;
    const content = fresh.get(box.id);
    fresh.delete(box.id);
    if (content) editor.commands.insertContent(content);
    editor.commands.focus('end');
  }, [editor]);

  const drag = (e: PointerEvent, wide: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const { scale } = viewOf(view);
    const start = { x: e.clientX, y: e.clientY };
    const at = { x: box.x, y: box.y, w: box.w };
    const style = frame.current!.style;
    handle.onpointermove = (m) => {
      const dx = (m.clientX - start.x) / scale;
      const dy = (m.clientY - start.y) / scale;
      if (wide) at.w = Math.min(page.w - box.x, Math.max(80, box.w + dx));
      else {
        at.x = Math.min(page.w - 40, Math.max(0, box.x + dx));
        at.y = onLines(page, Math.min(page.h - 30, Math.max(0, box.y + dy)));
      }
      Object.assign(style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px` });
    };
    handle.onpointerup = handle.onpointercancel = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      if (at.x !== box.x || at.y !== box.y || at.w !== box.w) session.history.step(() => doc.setBox(box.id, at));
    };
  };

  return (
    <div ref={frame} className={`text-box ${editable ? 'editable' : ''}`} style={{ left: box.x, top: box.y, width: box.w }}>
      <EditorContent editor={editor} className="text-body" />
      {editable && (
        <>
          <span className="grip move" title="Drag to move" onPointerDown={(e) => drag(e, false)} />
          <span className="grip widen" title="Drag to change the width" onPointerDown={(e) => drag(e, true)} />
        </>
      )}
    </div>
  );
}

const viewOf = (view: PageView) => {
  const { a } = new DOMMatrix(view.overlay.style.transform);
  return { scale: a };
};

/** Formatting for the text being typed. */
export function TextBar({ focused, history, onLink, onDelete }: { focused: Focused; history: History; onLink: () => void; onDelete: () => void }) {
  const { editor } = focused;
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive('heading', { level: 1 }), h2: e.isActive('heading', { level: 2 }),
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'),
      bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList'), checks: e.isActive('taskList'),
    }),
  });
  const run = () => editor.chain().focus();
  const buttons = [
    { name: 'Title', face: Heading1, on: on.h1, do: () => run().toggleHeading({ level: 1 }).run() },
    { name: 'Heading', face: Heading2, on: on.h2, do: () => run().toggleHeading({ level: 2 }).run() },
    { name: 'Bold', face: Bold, on: on.bold, do: () => run().toggleBold().run() },
    { name: 'Italic', face: Italic, on: on.italic, do: () => run().toggleItalic().run() },
    { name: 'Underline', face: Underline, on: on.underline, do: () => run().toggleUnderline().run() },
    { name: 'Bullet list', face: List, on: on.bullets, do: () => run().toggleBulletList().run() },
    { name: 'Numbered list', face: ListOrdered, on: on.numbers, do: () => run().toggleOrderedList().run() },
    { name: 'Checklist', face: ListChecks, on: on.checks, do: () => run().toggleTaskList().run() },
  ];
  return (
    <div className="text-bar" role="toolbar" aria-label="Text" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {buttons.map(({ name, face: Face, on, do: act }) => (
        <button key={name} className="icon" aria-label={name} title={name} aria-pressed={on} onClick={() => { history.cut(); act(); history.cut(); }}><Face /></button>
      ))}
      <button className="icon" aria-label="Link to a page" title="Link to a page" onClick={onLink}><Link2 /></button>
      <button className="icon" aria-label="Delete this text" title="Delete this text" onClick={onDelete}><Trash2 /></button>
    </div>
  );
}
