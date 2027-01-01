import { Hand, LassoSelect, Plus, Shapes, Trash2, Type } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { Tool } from '../ink/page-view.ts';
import type { Figure } from '../ink/shapes.ts';
import type { Pen, PenKind } from '../ink/stroke.ts';
import { Choice, Menu, Segments } from './kit.tsx';
import { inkOnDark, markerOnDark } from '../ink/shade.ts';
import { change, useSettings } from './settings.ts';
import { useShade } from './theme.ts';

const INKS = ['#1b2a4a', '#000000', '#5b6675', '#2f4bd8', '#0b7772', '#2f7d4f', '#c2333b', '#d9731a', '#7a45b0', '#bc2d66'];
const BRIGHTS = ['#ffe169', '#ffc98a', '#ffb3c1', '#c5f0a4', '#a8e6f0', '#d9c8ff'];
export const colorsFor = (kind: PenKind) => (kind === 'highlighter' ? BRIGHTS : INKS);
const WIDTHS: Record<PenKind, { min: number; max: number; usual: number }> = {
  fountain: { min: 1, max: 9, usual: 2.6 },
  ballpoint: { min: 0.8, max: 8, usual: 2 },
  highlighter: { min: 8, max: 44, usual: 20 },
};
const KINDS: { id: PenKind; name: string }[] = [
  { id: 'fountain', name: 'Fountain' },
  { id: 'ballpoint', name: 'Ballpoint' },
  { id: 'highlighter', name: 'Highlighter' },
];
export const MAX_PENS = 6;

export const COLOR_NAMES: Record<string, string> = {
  '#1b2a4a': 'Navy', '#000000': 'Black', '#5b6675': 'Grey', '#c2333b': 'Red', '#d9731a': 'Orange',
  '#2f7d4f': 'Green', '#1f6fc4': 'Blue', '#7a45b0': 'Purple', '#ffe169': 'Yellow', '#ffc98a': 'Peach',
  '#ffb3c1': 'Pink', '#c5f0a4': 'Lime', '#a8e6f0': 'Aqua', '#d9c8ff': 'Lilac',
  '#c25a10': 'Orange', '#8a6a00': 'Gold', '#0f7a80': 'Teal', '#b0357e': 'Magenta',
  '#2f4bd8': 'Royal blue', '#0b7772': 'Teal', '#bc2d66': 'Rose',
};
const colorName = (c: string) => COLOR_NAMES[c] ?? 'Your colour';

const barrel = 'var(--barrel)';

/** A pen hanging point down, with its own ink colour. */
export function PenPicture({ pen }: { pen: Pen }) {
  return (
    <svg viewBox="0 0 34 84" width="34" height="84" aria-hidden="true">
      {pen.kind === 'highlighter' ? (
        <>
          <path fill="#fbfcff" stroke="#aeb9cf" d="M5 0h24v46q0 6-4 9v8H9v-8q-4-3-4-9Z" />
          <path fill={pen.color} d="M5.500 18h23v24h-23Z" />
          <path fill={pen.color} stroke="#0000001f" d="M10.500 63h13v10l-13 8Z" />
        </>
      ) : pen.kind === 'fountain' ? (
        <>
          <path fill={barrel} d="M6 0h22v44q0 8-4 12H10q-4-4-4-12Z" />
          <path fill="#fff" opacity=".2" d="M10 0h3.500v34H10Z" />
          <path fill="#ffb169" d="M6 36h22v5H6Z" />
          <path fill={pen.color} stroke="#ffffff40" strokeWidth=".8" d="M11 56h12q1.500 12-6 28-7.500-16-6-28Z" />
          <path fill="#fff" opacity=".9" d="M16.400 64h1.200l-.4 16h-.4ZM15 62q2-2.500 4 0-2 3.500-4 0Z" />
        </>
      ) : (
        <>
          <path fill={pen.color} stroke="#ffffff40" strokeWidth=".8" d="M8 0h18v50H8Z" />
          <path fill="#fff" opacity=".28" d="M12 0h3v50h-3Z" />
          <path fill="#8d98b0" d="M8 50h18l-5.500 22h-7Z" />
          <path fill="#fff" opacity=".3" d="M12 50h3l.5 22H14Z" />
          <path fill={pen.color} d="M14.400 72h5.200l-1.700 10h-1.800Z" />
        </>
      )}
    </svg>
  );
}

const EraserPicture = () => (
  <svg viewBox="0 0 34 84" width="34" height="84" aria-hidden="true">
    <path fill="#5b7cd6" d="M4 0h26v52H4Z" />
    <path fill="#fff" opacity=".7" d="M4 36h26v3H4ZM4 43h26v3H4Z" />
    <path fill="#f4aeb9" d="M5.500 52h23v18q0 8-7.500 8h-8q-7.500 0-7.500-8Z" />
    <path fill="#fff" opacity=".35" d="M9 54h3v19l-3-2Z" />
  </svg>
);

/** Thickness as people know it from pens in a shop. A page unit is 1/96 inch. */
export const thickness = (width: number) => `${(width * 0.75).toFixed(1).replace('.0', '')} pt`;
export const kindName = (kind: PenKind) => KINDS.find((k) => k.id === kind)!.name;
export const anotherPen = (pens: Pen[]): Pen => ({ kind: 'ballpoint', color: INKS[(pens.length * 3) % INKS.length]!, width: 2 });

export function PenEditor({ pen, only, onChange, onRemove, children }: {
  pen: Pen; only: boolean; onChange: (pen: Pen) => void; onRemove: () => void; children?: ReactNode;
}) {
  const dark = useShade();
  const range = WIDTHS[pen.kind];
  const filled = `${((pen.width - range.min) / (range.max - range.min)) * 100}%`;
  return (
    <div className="pen-editor">
      <Segments label="Kind of pen" value={pen.kind} options={KINDS} onChange={(kind) => {
        const same = colorsFor(kind) === colorsFor(pen.kind);
        onChange({ kind, width: WIDTHS[kind].usual, color: same ? pen.color : colorsFor(kind)[0]! });
      }} />
      <div className="choice" role="group" aria-label="Colour">
        <span className="choice-label">Colour</span>
        <Swatches colors={colorsFor(pen.kind)} value={pen.color} onChange={(color) => onChange({ ...pen, color })} />
      </div>
      <label className="choice">
        <span className="choice-label">Thickness<span className="note">{thickness(pen.width)}</span></span>
        <input type="range" style={{ '--filled': filled } as CSSProperties} min={range.min} max={range.max} step="0.2" value={pen.width} onChange={(e) => onChange({ ...pen, width: +e.target.value })} />
        <svg className="sample" style={{ background: dark ? '#221a3a' : '#fffffe' }} viewBox="0 0 300 70" aria-hidden="true">
          <path d="M26 44C52 12 64 22 78 42S112 52 132 28 170 20 186 42s46 10 88-16" fill="none" stroke={!dark ? pen.color : pen.kind === 'highlighter' ? markerOnDark(pen.color) : inkOnDark(pen.color)} strokeWidth={pen.width} strokeLinecap="round" />
        </svg>
      </label>
      {children}
      {!only && <button className="row" onClick={onRemove}><Trash2 />Remove this pen</button>}
    </div>
  );
}

export function Swatches({ colors, value, onChange, fixed }: {
  colors: string[]; value?: string; onChange: (color: string) => void;
  /** Only these colours, without one of the user's own. */
  fixed?: boolean;
}) {
  return (
    <div className="swatches">
      {colors.map((c) => (
        <button key={c} type="button" className="swatch" style={{ '--c': c } as CSSProperties} aria-label={colorName(c)} title={colorName(c)} aria-pressed={c === value} onClick={() => onChange(c)} />
      ))}
      {!fixed && <label className={`swatch any ${value && !colors.includes(value) ? 'on' : ''}`} style={value && !colors.includes(value) ? { '--c': value } as CSSProperties : undefined} title="Your own colour">
        <Plus /><input type="color" aria-label="Your own colour" value={value ?? '#1b2a4a'} onChange={(e) => onChange(e.target.value)} />
      </label>}
    </div>
  );
}

const TOOLS: { id: Tool; name: string; face: typeof Type }[] = [
  { id: 'lasso', name: 'Select: draw around ink, or tap a picture', face: LassoSelect },
  { id: 'text', name: 'Type: tap the page to start', face: Type },
  { id: 'hand', name: 'Move the page', face: Hand },
];

const FIGURES: { id: Figure; name: string; path: string }[] = [
  { id: 'line', name: 'Line', path: 'M4 20 20 4' },
  { id: 'arrow', name: 'Arrow', path: 'M4 20 20 4M11 4h9v9' },
  { id: 'arrows', name: 'Two-way arrow', path: 'M4 20 20 4M13 4h7v7M4 13v7h7' },
  { id: 'box', name: 'Rectangle', path: 'M3 6h18v12H3z' },
  { id: 'ellipse', name: 'Ellipse', path: 'M3 12a9 7 0 1 0 18 0 9 7 0 1 0-18 0' },
  { id: 'triangle', name: 'Triangle', path: 'M12 4l9 16H3z' },
  { id: 'diamond', name: 'Diamond', path: 'M12 3l9 9-9 9-9-9z' },
  { id: 'axes', name: 'Graph axes', path: 'M5 3v16h16M2 6l3-3 3 3M18 16l3 3-3 3' },
];
const FigurePicture = ({ path }: { path: string }) => <svg className="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;

function ShapeTool({ on, onTool }: { on: boolean; onTool: () => void }) {
  const { shape } = useSettings();
  const now = FIGURES.find((f) => f.id === shape);
  const face = now ? <FigurePicture path={now.path} /> : <Shapes />;
  if (!on) return <button className="icon" aria-label="Shapes" title="Shapes" aria-pressed={false} onClick={onTool}>{face}</button>;
  return (
    <Menu align="center" className="icon on" label={`${now?.name ?? 'Shapes'}, chosen. Change it`} face={face}>
      {(close) => (
        <>
          <button className="row" aria-pressed={!now} onClick={() => { change({ shape: null }); close(); }}><Shapes />Draw roughly, made neat</button>
          {FIGURES.map((f) => (
            <button key={f.id} className="row" aria-pressed={f.id === shape} onClick={() => { change({ shape: f.id }); close(); }}><FigurePicture path={f.path} />{f.name}</button>
          ))}
        </>
      )}
    </Menu>
  );
}

export function ToolTray({ tool, held, onTool }: { tool: Tool; held: boolean; onTool: (tool: Tool) => void }) {
  const { pens, pen: chosen, eraser } = useSettings();
  // While the pen's side button is held, show the eraser as the active tool.
  const active = held ? 'eraser' : tool;
  const writing = active === 'pen' || active === 'shape';
  const setPen = (at: number, pen: Pen) => change({ pens: pens.map((p, i) => (i === at ? pen : p)) });
  return (
    <div className="tray" role="toolbar" aria-label="Tools">
      {pens.map((pen, i) => {
        const on = writing && i === chosen;
        const name = `${colorName(pen.color)} ${pen.kind === 'fountain' ? 'fountain pen' : pen.kind}`;
        return on && !held ? (
          <Menu key={i} align="center" className="tool on" label={`${name}, chosen. Change it`} face={<PenPicture pen={pen} />}>
            {(close) => (
              <PenEditor pen={pen} only={pens.length === 1} onChange={(p) => setPen(i, p)} onRemove={() => {
                change({ pens: pens.filter((_, n) => n !== i), pen: 0 });
                close();
              }} />
            )}
          </Menu>
        ) : (
          <button key={i} className={`tool ${on ? 'on' : ''}`} aria-label={name} title={name} onClick={() => {
            change({ pen: i });
            if (tool !== 'shape') onTool('pen');
          }}><PenPicture pen={pen} /></button>
        );
      })}
      {pens.length < MAX_PENS && (
        <button className="icon add-pen" aria-label="Add a pen" title="Add a pen" onClick={() => {
          change({ pens: [...pens, anotherPen(pens)], pen: pens.length });
          onTool('pen');
        }}><Plus /></button>
      )}
      {active === 'eraser' && !held ? (
        <Menu align="center" className="tool on" label="Eraser, chosen. Change it" face={<EraserPicture />}>
          <Choice label="Rub out" value={eraser.whole ? 'whole' : 'part'} options={[
            { id: 'whole', name: 'Whole strokes' }, { id: 'part', name: 'Only what it touches' },
          ]} onChange={(v) => change({ eraser: { ...eraser, whole: v === 'whole' } })} />
          <label className="choice">
            <span className="choice-label">Size</span>
            <input type="range" style={{ '--filled': `${((eraser.size - 5) / 35) * 100}%` } as CSSProperties} min="5" max="40" value={eraser.size} onChange={(e) => change({ eraser: { ...eraser, size: +e.target.value } })} />
          </label>
        </Menu>
      ) : (
        <button className={`tool ${active === 'eraser' ? 'on' : ''}`} aria-label="Eraser" title="Eraser" onClick={() => onTool('eraser')}><EraserPicture /></button>
      )}
      <span className="split" />
      <ShapeTool on={active === 'shape'} onTool={() => onTool('shape')} />
      {TOOLS.map(({ id, name, face: Face }) => (
        <button key={id} className={`icon tool-${id}-button`} aria-label={name} title={name} aria-pressed={active === id} onClick={() => onTool(active === id ? 'pen' : id)}><Face /></button>
      ))}
    </div>
  );
}
