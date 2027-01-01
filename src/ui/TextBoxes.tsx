import Collaboration from '@tiptap/extension-collaboration';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import type { PageView } from '../ink/page-view.ts';
import type { Page } from '../pages/note-doc.ts';
import { plainText, type TextBox } from '../pages/page-doc.ts';
import { gapOf } from '../pages/paper.ts';
import type { Session } from '../pages/session.ts';
import { isBlank, isKnown, TEXT_KIT, toFirstCell } from './text-kit.ts';
import { useShade } from './theme.ts';

const PDF_LINE = 26;
export const lineOf = (page: Page) => (page.pdf ? PDF_LINE : gapOf(page.paper));
/** Whether a page has lines to write on. */
export const lined = ({ pdf, paper }: Page) => !pdf && ['ruled', 'grid', 'cornell'].includes(paper.style);

/** Move a text box so that its words stand on the paper's lines. */
export function onLines(page: Page, y: number): number {
  if (!lined(page)) return y;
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
  const dark = useShade();
  const doc = shared.session.pages.get(page.id);
  const place = view.place(page.id);
  if (!doc || !place) return null;
  return (
    <div className={`page-text ${dark && !page.pdf ? 'dark' : ''}`} style={{ left: place.x, top: place.y, '--line': `${lineOf(page)}px` } as CSSProperties}>
      {doc.boxes().map((box) => (isKnown(box.body)
        ? <Box key={box.id} box={box} page={page} view={view} {...shared} />
        : <NewerBox key={box.id} box={box} />))}
    </div>
  );
}

/** Text with something in it that this version of the app does not know. It can be read, not changed. */
function NewerBox({ box }: { box: TextBox }) {
  return (
    <div className="text-box" style={{ left: box.x, top: box.y, width: box.w }}>
      <p className="newer">Update NoteSparrow to edit this text.</p>
      <div className="text-body"><div className="ProseMirror">{plainText(box.body)}</div></div>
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
      if (isBlank(editor) && doc.texts.has(box.id)) setTimeout(() => session.history.step(() => doc.removeBox(box.id)));
    },
  }, [box.body]);

  useEffect(() => { editor?.setEditable(editable, false); }, [editor, editable]);
  useEffect(() => {
    if (!editor || !fresh.has(box.id)) return;
    const content = fresh.get(box.id);
    fresh.delete(box.id);
    if (content) editor.commands.insertContent(content);
    if (content?.type === 'table') toFirstCell(editor);
    else editor.commands.focus('end');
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
