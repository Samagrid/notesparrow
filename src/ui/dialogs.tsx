import { FileText, Folder, NotebookText, StickyNote } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Item, Library } from '../library/library.ts';
import { NoteDoc, type Page } from '../pages/note-doc.ts';
import {
  LINE_COLORS, PAGE_SIZES, PAPER_COLORS, PAPER_GAPS, PAPER_STYLES, paperColors, type LineColor, type PageSize, type Paper,
  type PaperColor, type PaperGap,
} from '../pages/paper.ts';
import { templates, type Template } from '../pages/templates.ts';
import { storage } from '../storage/index.ts';
import { drawPaper } from '../ink/draw.ts';
import { dateNow } from './InsertMenu.tsx';
import { Choice, Dialog } from './kit.tsx';
import { webAddress } from './outside.ts';
import { pathTo } from './router.ts';

export function ItemIcon({ item }: { item: Item }) {
  if (item.type === 'pdf') return <FileText />;
  if (item.type === 'note') return <StickyNote />;
  return item.parent === null ? <NotebookText /> : <Folder />;
}

export function MoveDialog({ library, item, onClose }: { library: Library; item: Item; onClose: () => void }) {
  const rows: { folder: Item; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const folder of library.inside(parent)) {
      if (folder.type !== 'folder') continue;
      rows.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  const move = (to: string | null) => {
    library.move(item.id, to);
    onClose();
  };
  return (
    <Dialog title={`Move “${item.name}” to`} onClose={onClose}>
      <div className="list tall">
        {rows.map(({ folder, depth }) => (
          <button key={folder.id} className="row" style={{ paddingLeft: 12 + depth * 22 }} disabled={folder.id === item.parent || !library.canMove(item.id, folder.id)} onClick={() => move(folder.id)}>
            <ItemIcon item={folder} /><span className="name">{folder.name}</span>
          </button>
        ))}
      </div>
      <div className="actions">
        {item.type === 'folder' && item.parent !== null && <button onClick={() => move(null)}>Make it a notebook</button>}
        <button onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

function PaperPicture({ paper }: { paper: Paper }) {
  return (
    <canvas className="paper-picture" width="104" height="136" ref={(canvas) => {
      const ctx = canvas?.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(0.4, 0, 0, 0.4, 0, 0);
      drawPaper(ctx, paper, { w: 260, h: 340 });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }} />
  );
}

const PaperDot = ({ fill }: { fill: string }) => <span className="paper-dot" style={{ background: fill }} />;

/** Everything there is to choose about paper. */
export function PaperChoices({ paper, size, onPaper, onSize }: {
  paper: Paper; size: PageSize; onPaper: (paper: Paper) => void; onSize: (size: PageSize) => void;
}) {
  return (
    <>
      <Choice label="Style" value={paper.style} onChange={(style) => onPaper({ ...paper, style })}
        options={PAPER_STYLES.map((s) => ({ ...s, face: <PaperPicture paper={{ ...paper, style: s.id }} /> }))} />
      <Choice label="Line spacing" value={paper.gap} onChange={(gap) => onPaper({ ...paper, gap })}
        options={(Object.keys(PAPER_GAPS) as PaperGap[]).map((id) => ({ id, name: PAPER_GAPS[id].name }))} />
      <Choice label="Colour" value={paper.color} onChange={(color) => onPaper({ ...paper, color })}
        options={(Object.keys(PAPER_COLORS) as PaperColor[]).map((id) => ({ id, name: PAPER_COLORS[id].name, face: <PaperDot fill={PAPER_COLORS[id].fill} /> }))} />
      {paper.style !== 'blank' && (
        <Choice label="Lines" value={paper.lines ?? 'auto'} onChange={(lines) => {
          const { lines: _, ...rest } = paper;
          onPaper(lines === 'auto' ? rest : { ...rest, lines });
        }} options={[
          { id: 'auto' as LineColor | 'auto', name: 'Usual', face: <PaperDot fill={paperColors({ ...paper, lines: undefined }).line} /> },
          ...(Object.keys(LINE_COLORS) as LineColor[]).map((id) => ({ id, name: LINE_COLORS[id].name, face: <PaperDot fill={LINE_COLORS[id].line} /> })),
        ]} />
      )}
      <Choice label="Size" value={size} onChange={onSize}
        options={(Object.keys(PAGE_SIZES) as PageSize[]).map((id) => ({ id, name: PAGE_SIZES[id].name }))} />
    </>
  );
}

export function PaperDialog({ paper: start, size: startSize, only, onDone, onClose }: {
  paper: Paper; size: PageSize; only: boolean;
  onDone: (paper: Paper, size: PageSize, all: boolean) => void; onClose: () => void;
}) {
  const [paper, setPaper] = useState(start);
  const [size, setSize] = useState(startSize);
  const done = (all: boolean) => {
    onDone(paper, size, all);
    onClose();
  };
  return (
    <Dialog title="Paper" onClose={onClose} wide>
      <PaperChoices paper={paper} size={size} onPaper={setPaper} onSize={setSize} />
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        {!only && <button onClick={() => done(false)}>Use on this page</button>}
        <button className="main" onClick={() => done(true)}>{only ? 'Use this paper' : 'Use on every page'}</button>
      </div>
    </Dialog>
  );
}

export interface PageLink { href: string; label: string }
/** The page whose link was copied last, offered first when adding a link. */
export const copied: { link: PageLink | null } = { link: null };

export const linkTo = (item: Item, page: Page | undefined, number: number, count: number): PageLink => ({
  href: pathTo({ at: 'note', id: item.id, page: page?.id }),
  label: count > 1 ? `${item.name}, page ${number}` : item.name,
});

export function LinkDialog({ library, onPick, onClose }: {
  library: Library; onPick: (link: PageLink) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [number, setNumber] = useState('1');
  useEffect(() => {
    if (item) void NoteDoc.open(item.id, storage).then((note) => setPages(note.pages()));
  }, [item]);
  const found = library.items
    .filter((i) => i.type !== 'folder' && !library.isTrashed(i.id) && i.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.changed - a.changed).slice(0, 40);
  const n = Number(number);
  const valid = Number.isInteger(n) && n >= 1 && n <= pages.length;
  const pick = (link: PageLink) => {
    onPick(link);
    onClose();
  };
  return (
    <Dialog title="Link to a page" onClose={onClose}>
      {item ? (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (valid) pick(linkTo(item, pages[n - 1], n, pages.length));
        }}>
          <p className="chosen"><ItemIcon item={item} />{item.name}</p>
          <label className="field">Page number, 1 to {pages.length || '…'}
            <input autoFocus type="number" min="1" max={pages.length} value={number} onFocus={(e) => e.target.select()} onChange={(e) => setNumber(e.target.value)} />
          </label>
          <div className="actions">
            <button type="button" onClick={() => setItem(null)}>Choose another</button>
            <button className="main" disabled={!valid}>Add link</button>
          </div>
        </form>
      ) : (
        <>
          {copied.link && (
            <button className="row copied" onClick={() => pick(copied.link!)}>
              <span className="name">{copied.link.label}</span><span className="note">Copied</span>
            </button>
          )}
          <label className="field">Find a note or PDF
            <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="list tall">
            {found.map((i) => (
              <button key={i.id} className="row" onClick={() => setItem(i)}>
                <ItemIcon item={i} /><span className="name">{i.name}</span>
                <span className="note">{library.path(i.id).map((f) => f.name).join(' / ')}</span>
              </button>
            ))}
            {!found.length && <p className="quiet">No note or PDF has that name.</p>}
          </div>
        </>
      )}
    </Dialog>
  );
}

export function WebLinkDialog({ start, onDone, onClose }: {
  /** `text` is missing when the words are already there. */
  start: { address: string; text?: string }; onDone: (address: string | null, text: string) => void; onClose: () => void;
}) {
  const [address, setAddress] = useState(start.address);
  const [text, setText] = useState(start.text ?? '');
  const whole = webAddress(address);
  return (
    <Dialog title="Web link" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!whole) return;
        onDone(whole, text.trim() || address.trim());
        onClose();
      }}>
        <label className="field">Web or email address
          <input autoFocus inputMode="url" autoCapitalize="off" autoCorrect="off" value={address} placeholder="example.com" onFocus={(e) => e.target.select()} onChange={(e) => setAddress(e.target.value)} />
        </label>
        {start.text !== undefined && (
          <label className="field">Words to show
            <input value={text} placeholder={address} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        <div className="actions">
          {start.address && <button type="button" className="aside" onClick={() => { onDone(null, ''); onClose(); }}>Remove link</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="main" disabled={!whole}>{start.address ? 'Change link' : 'Add link'}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function TemplateDialog({ onPick, onClose }: { onPick: (template: Template) => void; onClose: () => void }) {
  return (
    <Dialog title="Page from a template" onClose={onClose}>
      <div className="list tall">
        {templates(dateNow()).map((t) => (
          <button key={t.id} className="row template" onClick={() => { onPick(t); onClose(); }}>
            <PaperPicture paper={t.paper} />
            <span><b>{t.name}</b><span className="note">{t.about}</span></span>
          </button>
        ))}
      </div>
      <div className="actions"><button onClick={onClose}>Cancel</button></div>
    </Dialog>
  );
}

export function GoDialog({ number, count, onDone, onClose }: { number: number; count: number; onDone: (n: number) => void; onClose: () => void }) {
  const [text, setText] = useState(String(number));
  const n = Number(text);
  const valid = Number.isInteger(n) && n >= 1 && n <= count;
  return (
    <Dialog title="Go to a page" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onDone(n);
        onClose();
      }}>
        <label className="field">Page number, 1 to {count}
          <input autoFocus type="number" min="1" max={count} value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="main" disabled={!valid}>Go</button>
        </div>
      </form>
    </Dialog>
  );
}
