import { Hand, LassoSelect, Plus, Shapes, Trash2, Type } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Tool } from '../ink/page-view.ts';
import type { Figure } from '../ink/shapes.ts';
import type { Pen, PenKind } from '../ink/stroke.ts';
import { Choice, Menu } from './kit.tsx';
import { change, useSettings } from './settings.ts';

const INKS = ['#1b2a4a', '#000000', '#5b6675', '#c2333b', '#d9731a', '#2f7d4f', '#1f6fc4', '#7a45b0'];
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
const MAX_PENS = 6;

export const COLOR_NAMES: Record<string, string> = {
  '#1b2a4a': 'Navy', '#000000': 'Black', '#5b6675': 'Grey', '#c2333b': 'Red', '#d9731a': 'Orange',
  '#2f7d4f': 'Green', '#1f6fc4': 'Blue', '#7a45b0': 'Purple', '#ffe169': 'Yellow', '#ffc98a': 'Peach',
  '#ffb3c1': 'Pink', '#c5f0a4': 'Lime', '#a8e6f0': 'Aqua', '#d9c8ff': 'Lilac',
  '#c25a10': 'Orange', '#8a6a00': 'Gold', '#0f7a80': 'Teal', '#b0357e': 'Magenta',
};
const colorName = (c: string) => COLOR_NAMES[c] ?? 'Your colour';

/** A pen hanging point down, with its own ink colour and thickness. */
function PenPicture({ pen }: { pen: Pen }) {
  const { min, max } = WIDTHS[pen.kind];
  const t = Math.min(1, Math.max(0, (pen.width - min) / (max - min)));
  return (
    <svg viewBox="0 0 30 72" width="30" height="72" aria-hidden="true">
      {pen.kind === 'highlighter' ? (
        <>
          <path fill="#fff" stroke="#8a99b0" d="M4.5 0v42q0 4 4 6v5h13v-5q4-2 4-6V0" />
          <path fill={pen.color} d="M5 14h20v20H5z" />
          <path fill={pen.color} stroke="#00000030" d="M9.5 53.500h11V62l-11 6z" />
        </>
      ) : pen.kind === 'fountain' ? (
        <>
          <path fill="#1b2a4a" d="M6 0h18v36q0 5-3 9H9q-3-4-3-9z" />
          <path className="band" d="M6 30h18v4H6z" />
          <path fill={pen.color} stroke="#00000030" d="M9 45h12q1 9-6 23-7-14-6-23z" />
          <path stroke="#fff" strokeWidth="1.200" d="M15 53v12" opacity=".8" />
          <circle cx="15" cy="52" r="1.600" fill="#fff" opacity=".9" />
        </>
      ) : (
        <>
          <path fill="#fff" stroke="#8a99b0" d="M7.500 0v44h15V0" />
          <path fill={pen.color} d="M8 24h14v20H8z" />
          <path fill="#76849a" d="M8 44h14l-4.500 17h-5z" />
          <path fill={pen.color} d="M12.500 61h5L16 68h-2z" />
        </>
      )}
      {/* How thick it writes, on the barrel. */}
      <rect x="10" y={10 - 1 - t * 3} width="10" height={2 + t * 6} rx={1 + t * 3} fill={pen.kind === 'fountain' ? '#fff' : pen.color} opacity={pen.kind === 'highlighter' ? 0 : 0.9} />
    </svg>
  );
}

const EraserPicture = () => (
  <svg viewBox="0 0 34 72" width="34" height="72" aria-hidden="true">
    <path fill="#f3b9c0" stroke="#c98a93" d="M6.500 40h21v20q0 6-6 6h-9q-6 0-6-6z" />
    <path fill="#7fa0d6" d="M4 0h26v46H4z" />
    <path fill="#fff" opacity=".55" d="M4 30h26v3H4zM4 36h26v3H4z" />
  </svg>
);

function PenEditor({ pen, only, onChange, onRemove }: {
  pen: Pen; only: boolean; onChange: (pen: Pen) => void; onRemove: () => void;
}) {
  const range = WIDTHS[pen.kind];
  return (
    <div className="pen-editor">
      <Choice label="Kind" value={pen.kind} options={KINDS} onChange={(kind) => {
        const same = colorsFor(kind) === colorsFor(pen.kind);
        onChange({ kind, width: WIDTHS[kind].usual, color: same ? pen.color : colorsFor(kind)[0]! });
      }} />
      <div className="choice" role="group" aria-label="Colour">
        <span className="choice-label">Colour</span>
        <Swatches colors={colorsFor(pen.kind)} value={pen.color} onChange={(color) => onChange({ ...pen, color })} />
      </div>
      <label className="choice">
        <span className="choice-label">Thickness</span>
        <input type="range" min={range.min} max={range.max} step="0.2" value={pen.width} onChange={(e) => onChange({ ...pen, width: +e.target.value })} />
        <svg className="sample" viewBox="0 0 240 48" aria-hidden="true">
          <path d="M14 30c30-26 52 18 84 0s60-22 128-4" fill="none" stroke={pen.color} strokeWidth={pen.width} strokeLinecap="round" />
        </svg>
      </label>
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
        <input type="color" aria-label="Your own colour" value={value ?? '#1b2a4a'} onChange={(e) => onChange(e.target.value)} />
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
          change({ pens: [...pens, { kind: 'ballpoint', color: INKS[(pens.length * 3) % INKS.length]!, width: 2 }], pen: pens.length });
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
            <input type="range" min="5" max="40" value={eraser.size} onChange={(e) => change({ eraser: { ...eraser, size: +e.target.value } })} />
          </label>
        </Menu>
      ) : (
        <button className={`tool ${active === 'eraser' ? 'on' : ''}`} aria-label="Eraser" title="Eraser" onClick={() => onTool('eraser')}><EraserPicture /></button>
      )}
      <span className="gap" />
      <ShapeTool on={active === 'shape'} onTool={() => onTool('shape')} />
      {TOOLS.map(({ id, name, face: Face }) => (
        <button key={id} className={`icon tool-${id}-button`} aria-label={name} title={name} aria-pressed={active === id} onClick={() => onTool(active === id ? 'pen' : id)}><Face /></button>
      ))}
    </div>
  );
}
