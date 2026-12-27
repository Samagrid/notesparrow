import { useEditorState, type Editor } from '@tiptap/react';
import {
  ALargeSmall, Baseline, Bold, ChevronDown, EllipsisVertical, Highlighter, Italic, List, ListChecks, ListIndentDecrease,
  ListIndentIncrease, ListOrdered, Paintbrush, RemoveFormatting, Strikethrough, Subscript, Superscript, Table, Tag as TagFace,
  TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2, Underline,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import type { History } from '../pages/history.ts';
import { TAGS, type Tag } from '../pages/tags.ts';
import { Menu } from './kit.tsx';
import {
  clearFormatting, FONTS, indentBy, inTable, onTable, paintFormat, pickFormat, setAlign, setStyle, SIZES, TABLE_ACTIONS,
  toggleTag, USUAL_SIZE, type Picked,
} from './text-kit.ts';
import type { Focused } from './TextBoxes.tsx';
import { Swatches } from './ToolTray.tsx';

const TEXT_COLORS = ['#5b6675', '#c2333b', '#c25a10', '#8a6a00', '#2f7d4f', '#0f7a80', '#1f6fc4', '#7a45b0', '#b0357e'];
const MARKERS = ['#ffe169', '#ffc98a', '#ffb3c1', '#c5f0a4', '#a8e6f0', '#d9c8ff'];

const STYLES = [
  { id: 'text', name: 'Text' },
  { id: 'h1', name: 'Title' },
  { id: 'h2', name: 'Heading' },
  { id: 'h3', name: 'Small heading' },
  { id: 'quote', name: 'Quote' },
  { id: 'code', name: 'Code' },
] as const;
type Style = (typeof STYLES)[number]['id'];

function styleOf(e: Editor): Style {
  for (const level of [1, 2, 3] as const) if (e.isActive('heading', { level })) return `h${level}`;
  return e.isActive('codeBlock') ? 'code' : e.isActive('blockquote') ? 'quote' : 'text';
}

function setStyleOf(e: Editor, style: Style): void {
  const run = e.chain().focus();
  if (e.isActive('blockquote')) run.lift('blockquote');
  if (style === 'code') run.setCodeBlock().run();
  else if (style === 'text') run.setParagraph().run();
  else if (style === 'quote') run.setParagraph().setBlockquote().run();
  else run.setHeading({ level: +style[1]! as 1 | 2 | 3 }).run();
}

/** Keeps the cursor in the text while something outside it is tapped. */
export const keepCursor = {
  onPointerDown: (e: { preventDefault(): void }) => e.preventDefault(),
  onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
};

/** Formatting for the text being typed. */
export function TextBar({ focused, history, painter, onPainter, onDelete }: {
  focused: Focused; history: History; painter: Picked | null; onPainter: (picked: Picked | null) => void; onDelete: () => void;
}) {
  const { editor } = focused;
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: styleOf(e),
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'),
      strike: e.isActive('strike'), sub: e.isActive('subscript'), sup: e.isActive('superscript'),
      bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList'), checks: e.isActive('taskList'),
      color: e.getAttributes('textStyle').color as string | undefined ?? undefined,
      size: e.getAttributes('textStyle').size as number | null ?? null,
      font: e.getAttributes('textStyle').font as string | null ?? null,
      marker: e.getAttributes('highlight').color as string | undefined,
      align: e.isActive({ align: 'center' }) ? 'center' : e.isActive({ align: 'right' }) ? 'right' : null,
      tag: TAGS.find((t) => e.isActive({ tag: t.id }))?.id ?? null as Tag | null,
      table: inTable(e),
    }),
  });
  /** Each button is one step for undo. */
  const step = (act: () => void) => () => {
    history.cut();
    act();
    history.cut();
  };
  const run = () => editor.chain().focus();
  const button = (name: string, Face: typeof Bold, pressed: boolean | undefined, act: () => void) => (
    <button className="icon" aria-label={name} title={name} aria-pressed={pressed} onClick={step(act)}><Face /></button>
  );
  const row = (close: () => void, name: string, face: ReactNode, pressed: boolean | undefined, act: () => void) => (
    <button key={name} className="row" aria-pressed={pressed} onClick={() => { close(); step(act)(); }}>{face}{name}</button>
  );

  // With the paintbrush on, the next text that is selected or tapped gets the formatting.
  useEffect(() => {
    if (!painter) return;
    const paint = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.text-body')) return;
      // The selection is only final once the browser has dealt with the tap.
      setTimeout(() => {
        step(() => paintFormat(editor, painter))();
        onPainter(null);
      }, 30);
    };
    const stop = (e: KeyboardEvent) => { if (e.key === 'Escape') onPainter(null); };
    addEventListener('pointerup', paint);
    addEventListener('keydown', stop, true);
    return () => {
      removeEventListener('pointerup', paint);
      removeEventListener('keydown', stop, true);
    };
  }, [painter, editor]);

  return (
    <div className="text-bar" role="toolbar" aria-label="Text" {...keepCursor}>
      <Menu align="start" className="wide-face" label="Style" face={<><span>{STYLES.find((s) => s.id === on.style)!.name}</span><ChevronDown /></>}>
        {(close) => STYLES.map((s) => (
          <button key={s.id} className={`row style-${s.id}`} aria-pressed={s.id === on.style} onClick={() => { close(); step(() => setStyleOf(editor, s.id))(); }}>{s.name}</button>
        ))}
      </Menu>
      <Menu align="start" label="Font and size" face={<ALargeSmall />}>
        {(close) => (
          <div className="font-menu">
            {FONTS.map((f) => (
              <button key={f.name} className="row" style={{ fontFamily: f.family }} aria-pressed={f.id === on.font} onClick={() => { close(); step(() => setStyle(editor, { font: f.id }))(); }}>{f.name}</button>
            ))}
            <div className="choice" role="group" aria-label="Size">
              <span className="choice-label">Size</span>
              <div className="choice-options">
                {SIZES.map((size) => (
                  <button key={size} aria-pressed={size === (on.size ?? USUAL_SIZE)} onClick={() => { close(); step(() => setStyle(editor, { size: size === USUAL_SIZE ? null : size }))(); }}>{size}</button>
                ))}
              </div>
            </div>
          </div>
        )}
      </Menu>
      {button('Bold', Bold, on.bold, () => run().toggleBold().run())}
      {button('Italic', Italic, on.italic, () => run().toggleItalic().run())}
      {button('Underline', Underline, on.underline, () => run().toggleUnderline().run())}
      <Menu align="center" label="Text colour" face={<span className="inked" style={{ color: on.color }}><Baseline /></span>}>
        {(close) => (
          <>
            {row(close, 'Usual colour', <span className="dot" />, !on.color, () => setStyle(editor, { color: null }))}
            <Swatches fixed colors={TEXT_COLORS} value={on.color} onChange={(color) => { close(); step(() => setStyle(editor, { color }))(); }} />
          </>
        )}
      </Menu>
      <Menu align="center" label="Highlight" face={<span className="marked" style={{ background: on.marker }}><Highlighter /></span>}>
        {(close) => (
          <>
            {row(close, 'No highlight', <span className="dot none" />, !on.marker, () => run().unsetMark('highlight').run())}
            <Swatches fixed colors={MARKERS} value={on.marker} onChange={(color) => { close(); step(() => run().setMark('highlight', { color }).run())(); }} />
          </>
        )}
      </Menu>
      {button('Bullet list', List, on.bullets, () => run().toggleBulletList().run())}
      {button('Numbered list', ListOrdered, on.numbers, () => run().toggleOrderedList().run())}
      {button('Checklist', ListChecks, on.checks, () => run().toggleTaskList().run())}
      <Menu align="center" label="Position on the line" face={on.align === 'center' ? <TextAlignCenter /> : on.align === 'right' ? <TextAlignEnd /> : <TextAlignStart />}>
        <div className="icon-row">
          {button('Left', TextAlignStart, !on.align, () => setAlign(editor, null))}
          {button('Centre', TextAlignCenter, on.align === 'center', () => setAlign(editor, 'center'))}
          {button('Right', TextAlignEnd, on.align === 'right', () => setAlign(editor, 'right'))}
          {button('Move left', ListIndentDecrease, undefined, () => indentBy(editor, -1))}
          {button('Move right', ListIndentIncrease, undefined, () => indentBy(editor, 1))}
        </div>
      </Menu>
      <Menu align="center" label="Tag" face={on.tag ? <span className="tag-face" data-tag={on.tag} /> : <TagFace />}>
        {(close) => (
          <>
            {row(close, 'To do', <ListChecks />, on.checks, () => run().toggleTaskList().run())}
            {TAGS.map((t) => row(close, t.name, <span className="tag-face" data-tag={t.id} />, on.tag === t.id, () => toggleTag(editor, t.id)))}
          </>
        )}
      </Menu>
      {on.table && (
        <Menu align="center" label="Table" face={<Table />}>
          {(close) => Object.entries(TABLE_ACTIONS).map(([name, action]) => row(close, name, null, undefined, () => onTable(editor, action)))}
        </Menu>
      )}
      <Menu align="end" label="More formatting" face={<EllipsisVertical />}>
        {(close) => (
          <>
            {row(close, 'Strikethrough', <Strikethrough />, on.strike, () => run().toggleStrike().run())}
            {row(close, 'Raised', <Superscript />, on.sup, () => run().toggleMark('superscript').run())}
            {row(close, 'Lowered', <Subscript />, on.sub, () => run().toggleMark('subscript').run())}
            {row(close, 'Copy formatting', <Paintbrush />, !!painter, () => onPainter(painter ? null : pickFormat(editor)))}
            {row(close, 'Clear formatting', <RemoveFormatting />, undefined, () => clearFormatting(editor))}
          </>
        )}
      </Menu>
      <button className="icon" aria-label="Delete this text" title="Delete this text" onClick={onDelete}><Trash2 /></button>
    </div>
  );
}
