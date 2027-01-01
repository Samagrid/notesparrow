import { CornerDownLeft, FileUp, PenLine, Search } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Item, Library } from '../library/library.ts';
import { searchPages, type Hit } from '../search/search.ts';
import { storage } from '../storage/index.ts';
import { searchWords } from '../storage/storage.ts';
import { Cover, placeOf } from './Cover.tsx';
import { ItemIcon } from './dialogs.tsx';
import { say } from './kit.tsx';
import { go, type Route } from './router.ts';

interface Row { key: string; act: () => void; face: ReactNode }

const wherefrom = (library: Library, item: Item) => [item.type === 'pdf' && 'PDF', placeOf(library, item)].filter(Boolean).join(', ');

/** Finds notes, notebooks and words in them, from anywhere in the library. */
export function SearchDialog({ library, onNote, onPdf, onClose }: {
  library: Library; onNote: (name: string) => void; onPdf: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [problem, setProblem] = useState('');
  const [at, setAt] = useState(0);
  const asked = query.trim();
  useEffect(() => dialog.current!.showModal(), []);

  useEffect(() => {
    let old = false;
    setHits(null);
    setProblem('');
    if (!asked) return;
    const timer = setTimeout(() => {
      searchPages(library, storage, asked).then((h) => { if (!old) setHits(h); }, (e) => { if (!old) setProblem(say(e)); });
    }, 200);
    return () => { old = true; clearTimeout(timer); };
  }, [asked]);

  const open = (route: Route) => () => go(route);
  const words = searchWords(query);
  const named = (asked ? library.items.filter((i) => words.length && words.every((w) => i.name.toLowerCase().includes(w)) && !library.isTrashed(i.id)) : library.recent().slice(0, 5)).slice(0, 12);
  const item = (i: Item): Row => ({
    key: i.id,
    act: open(i.type === 'folder' ? { at: 'folder', id: i.id } : { at: 'note', id: i.id }),
    face: <>
      {i.type === 'folder' ? <span className="cover-icon"><ItemIcon item={i} /></span> : <Cover item={i} />}
      <span className="hit"><span className="name">{i.name}</span><span className="note">{wherefrom(library, i) || 'Notebook'}</span></span>
    </>,
  });
  const inside = (h: Hit): Row => ({
    key: h.item.id + h.page + h.source,
    act: open({ at: 'note', id: h.item.id, page: h.page, find: asked }),
    face: <>
      <Cover item={h.item} />
      <span className="hit"><span className="name">{h.item.name}{h.number ? `, page ${h.number}` : ''}</span>
        <span className="snippet">{h.before}<mark>{h.match}</mark>{h.after}</span>
        <span className="note">{wherefrom(library, h.item)}</span></span>
    </>,
  });
  const groups: { name: string; rows: Row[] }[] = [
    { name: asked ? 'Names' : 'Recent', rows: named.map(item) },
    { name: 'Notes and PDFs', rows: (hits ?? []).map(inside) },
    { name: 'Do something', rows: [
      { key: 'note', act: () => onNote(asked), face: <><PenLine /><span className="name">{asked ? `New note called “${asked}”` : 'New note'}</span></> },
      { key: 'pdf', act: onPdf, face: <><FileUp /><span className="name">Add a PDF</span></> },
    ] },
  ].filter((g) => g.rows.length);
  const rows = groups.flatMap((g) => g.rows);
  const chosen = Math.min(at, rows.length - 1);

  const pick = (row: Row) => {
    dialog.current!.close();
    row.act();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (chosen + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      setAt(next);
      list.current!.querySelectorAll('.found')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (rows[chosen]) pick(rows[chosen]);
    }
  };

  let n = 0;
  return (
    <dialog ref={dialog} className="palette" aria-label="Search" onClose={onClose} onPointerDown={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
      <label className="palette-field"><Search />
        <input autoFocus type="search" role="combobox" aria-expanded="true" aria-controls="found" aria-activedescendant={`found-${chosen}`} placeholder="Search notes and PDFs" aria-label="Search notes and PDFs"
          value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={key} />
        <button type="button" className="key" aria-label="Close search" onClick={() => dialog.current!.close()}>Esc</button>
      </label>
      <div ref={list} id="found" className="palette-list" role="listbox" aria-label="What was found">
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name}>
            <p className="group-name">{g.name}</p>
            {g.rows.map((row) => {
              const i = n++;
              return (
                <button key={row.key} id={`found-${i}`} role="option" aria-selected={i === chosen} tabIndex={-1} className="found" onPointerMove={() => setAt(i)} onClick={() => pick(row)}>
                  {row.face}{i === chosen && <CornerDownLeft className="enter" />}
                </button>
              );
            })}
            {g.name === 'Names' && hits && !hits.length && <p className="quiet nothing">No page has these words.</p>}
          </div>
        ))}
        {problem && <p role="alert" className="nothing">{problem}</p>}
      </div>
      <p className="palette-foot">
        {asked && hits && !hits.length && !named.length ? 'Nothing found. ' : ''}Search looks at names, typed text and the words in PDFs, but not at handwriting.
      </p>
    </dialog>
  );
}
