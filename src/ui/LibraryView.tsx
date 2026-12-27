import {
  ChevronDown, ChevronLeft, ChevronRight, Ellipsis, FileUp, FolderPlus, Plus, RotateCcw, Search, StickyNote, Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { NOTEBOOK_COLORS, type Item, type Library, type NotebookColor } from '../library/library.ts';
import { newPage } from '../pages/note-doc.ts';
import { storage } from '../storage/index.ts';
import { searchWords } from '../storage/storage.ts';
import { searchPages, type Hit } from '../search/search.ts';
import { ItemIcon, MoveDialog } from './dialogs.tsx';
import { ConfirmDialog, Menu, NameDialog, say } from './kit.tsx';
import { go, pathTo, type Route } from './router.ts';
import { getSettings } from './settings.ts';
import { pdfState, SyncRow, useSync } from './sync-ui.tsx';
import { loadCover, onCover } from './thumbs.ts';

type Ask =
  | { what: 'notebook' }
  | { what: 'folder'; parent: string }
  | { what: 'rename' | 'move' | 'destroy'; item: Item }
  | { what: 'empty' };

const when = (time: number) => {
  const date = new Date(time);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const year = date.getFullYear() === today.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year });
};

const colorOf = (library: Library, item: Item) => {
  const notebook = library.path(item.id)[0] ?? item;
  return NOTEBOOK_COLORS[notebook.color ?? 'slate'].fill;
};

export function LibraryView({ library, items, route }: { library: Library; items: Item[]; route: Route }) {
  const [query, setQuery] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState('');
  const syncing = useSync();
  const folder = route.at === 'folder' && !library.isTrashed(route.id) ? library.get(route.id) : undefined;
  const searching = query.trim() !== '';
  const close = () => setAsk(null);

  const create = (parent: string) => {
    const { paper, size } = getSettings();
    library.addNote(parent, 'Untitled note', [newPage(paper, size)])
      .then((id) => go({ at: 'note', id }), (error) => setNotice(say(error)));
  };

  const picker = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState('');
  const addPdfs = async (files: File[], parent: string) => {
    const failed: string[] = [];
    let last = '';
    for (const [i, file] of files.entries()) {
      const count = files.length > 1 ? `${i + 1} of ${files.length}: ` : '';
      const tell = (done: number) => setAdding(`Adding ${count}“${file.name}”, ${Math.round(done * 100)}%`);
      tell(0);
      try {
        const { importPdf } = await import('../pdf/import.ts');
        last = await importPdf(library, storage, file, parent, tell);
      } catch (error) {
        console.error(error);
        failed.push(say(error));
      }
    }
    setAdding('');
    setNotice(failed.join(' '));
    if (files.length === 1 && last) go({ at: 'note', id: last });
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 12_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const options = (item: Item) => (closeMenu: () => void) => {
    const row = (name: string, act: () => void) => <button className="row" onClick={() => { closeMenu(); act(); }}>{name}</button>;
    return (
      <>
        {row('Rename…', () => setAsk({ what: 'rename', item }))}
        {(item.parent !== null || library.notebooks().length > 1) && row('Move…', () => setAsk({ what: 'move', item }))}
        {item.type === 'folder' && item.parent === null && (
          <div className="swatches" role="group" aria-label="Notebook colour">
            {(Object.keys(NOTEBOOK_COLORS) as NotebookColor[]).map((c) => (
              <button key={c} className="swatch" style={{ '--c': NOTEBOOK_COLORS[c].fill } as CSSProperties} aria-label={NOTEBOOK_COLORS[c].name} title={NOTEBOOK_COLORS[c].name} aria-pressed={item.color === c} onClick={() => library.update(item.id, { color: c })} />
            ))}
          </div>
        )}
        {row('Move to trash', () => {
          library.toTrash(item.id);
          if (route.at === 'folder' && library.isTrashed(route.id)) go(item.parent ? { at: 'folder', id: item.parent } : { at: 'home' });
        })}
      </>
    );
  };

  let content: ReactNode;
  if (searching) content = <Results library={library} items={items} query={query} />;
  else if (route.at === 'trash') content = <Trash library={library} onAsk={setAsk} />;
  else if (folder) {
    const inside = library.inside(folder.id);
    const folders = inside.filter((i) => i.type === 'folder');
    const notes = inside.filter((i) => i.type !== 'folder');
    content = (
      <>
        <header className="content-head">
          <nav aria-label="Folders above this one">
            {library.path(folder.id).map((f) => <a key={f.id} href={pathTo({ at: 'folder', id: f.id })}>{f.name}<ChevronRight /></a>)}
          </nav>
          <h1><a className="up icon" aria-label="Back" href={pathTo(folder.parent ? { at: 'folder', id: folder.parent } : { at: 'home' })}><ChevronLeft /></a>{folder.name}</h1>
          <div className="head-actions">
            <button onClick={() => setAsk({ what: 'folder', parent: folder.id })}><FolderPlus />New folder</button>
            <button disabled={!!adding} onClick={() => picker.current!.click()}><FileUp />Add PDF</button>
            <button className="main" onClick={() => create(folder.id)}><Plus />New note</button>
          </div>
        </header>
        {folders.length > 0 && (
          <ul className="folders">
            {folders.map((f) => (
              <li key={f.id}>
                <a href={pathTo({ at: 'folder', id: f.id })} style={{ '--c': colorOf(library, f) } as CSSProperties}>
                  <span className="tab" />{f.name}<span className="note">{library.inside(f.id).length}</span>
                </a>
                <Menu label={`${f.name} options`} face={<Ellipsis />}>{options(f)}</Menu>
              </li>
            ))}
          </ul>
        )}
        <ul className="notes">
          {notes.map((n) => (
            <li key={n.id}>
              <a href={pathTo({ at: 'note', id: n.id })}>
                <Cover item={n} />
                <span className="name">{n.name}</span>
              </a>
              <div className="under"><span className="note">{pdfState(n, syncing) || `${n.type === 'pdf' ? 'PDF, ' : ''}${when(n.changed)}`}</span>
                <Menu label={`${n.name} options`} face={<Ellipsis />}>{options(n)}</Menu></div>
            </li>
          ))}
        </ul>
        {!inside.length && (
          <div className="empty">
            <p>This {folder.parent ? 'folder' : 'notebook'} is empty.</p>
            <button className="main" onClick={() => create(folder.id)}><StickyNote />Write your first note here</button>
            <button disabled={!!adding} onClick={() => picker.current!.click()}><FileUp />Add a PDF</button>
          </div>
        )}
      </>
    );
  } else {
    content = <div className="empty"><p>Choose a notebook to see what is in it.</p></div>;
  }

  return (
    <div className={`library ${folder || searching || route.at === 'trash' ? 'inside' : 'outside'}`}>
      <aside className="sidebar">
        <p className="brand"><img src="/icon.svg" alt="" width="30" height="30" />NoteSparrow</p>
        <label className="search"><Search />
          <input type="search" placeholder="Search notes and PDFs" aria-label="Search notes and PDFs" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <nav aria-label="Notebooks">
          <ul className="tree">
            {library.notebooks().map((n) => <Branch key={n.id} library={library} item={n} current={searching ? undefined : folder?.id} options={options} onPick={() => setQuery('')} />)}
          </ul>
          <button className="row new" onClick={() => setAsk({ what: 'notebook' })}><Plus />New notebook</button>
        </nav>
        <div>
          <SyncRow library={library} />
          <a className="row bin" aria-current={route.at === 'trash' && !searching ? 'page' : undefined} href={pathTo({ at: 'trash' })} onClick={() => setQuery('')}><Trash2 />Trash</a>
        </div>
      </aside>
      <main className="content"
        onDragOver={(e) => { if (folder && e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDrop={(e) => {
          if (!folder || !e.dataTransfer.files.length) return;
          e.preventDefault();
          if (!adding) void addPdfs([...e.dataTransfer.files], folder.id);
        }}>{content}</main>
      <input ref={picker} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => {
        const files = [...e.target.files!];
        e.target.value = '';
        if (files.length && folder) void addPdfs(files, folder.id);
      }} />
      {adding && <p className="notice" role="status">{adding}</p>}

      {notice && <p className="notice" role="alert">{notice}</p>}
      {ask?.what === 'notebook' && <NameDialog title="New notebook" action="Create" onClose={close} onDone={(name) => {
        const colors = Object.keys(NOTEBOOK_COLORS) as NotebookColor[];
        const id = library.add({ type: 'folder', name, parent: null, color: colors[library.notebooks().length % colors.length] });
        go({ at: 'folder', id });
      }} />}
      {ask?.what === 'folder' && <NameDialog title="New folder" action="Create" onClose={close} onDone={(name) => library.add({ type: 'folder', name, parent: ask.parent })} />}
      {ask?.what === 'rename' && <NameDialog title="Rename" action="Rename" start={ask.item.name} onClose={close} onDone={(name) => library.update(ask.item.id, { name })} />}
      {ask?.what === 'move' && <MoveDialog library={library} item={ask.item} onClose={close} />}
      {ask?.what === 'destroy' && (
        <ConfirmDialog title={`Delete “${ask.item.name}” for good?`} action="Delete for good" onClose={close} onDone={() => void library.destroy(ask.item.id).catch((e) => setNotice(say(e)))}>
          {ask.item.type === 'folder' ? 'Everything inside it is deleted too. ' : ''}This cannot be undone.
        </ConfirmDialog>
      )}
      {ask?.what === 'empty' && (
        <ConfirmDialog title="Empty the trash?" action="Delete everything in it" onClose={close} onDone={() => {
          void (async () => { for (const i of library.trash()) await library.destroy(i.id); })().catch((e) => setNotice(say(e)));
        }}>
          {library.trash().length} {library.trash().length === 1 ? 'item is' : 'items are'} deleted for good. This cannot be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}

function Branch({ library, item, current, options, onPick }: {
  library: Library; item: Item; current?: string; options: (item: Item) => (close: () => void) => ReactNode; onPick: () => void;
}) {
  const folders = library.inside(item.id).filter((i) => i.type === 'folder');
  const holds = current !== undefined && library.path(current).some((f) => f.id === item.id);
  const [open, setOpen] = useState(holds);
  useEffect(() => { if (holds) setOpen(true); }, [holds]);
  return (
    <li>
      <div className="branch" aria-current={item.id === current ? 'page' : undefined}>
        {folders.length ? (
          <button className="caret" aria-label={`${open ? 'Hide' : 'Show'} folders in ${item.name}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown /> : <ChevronRight />}
          </button>
        ) : <span className="caret" />}
        <a href={pathTo({ at: 'folder', id: item.id })} onClick={onPick}>
          {item.parent === null && <span className="spine" style={{ background: NOTEBOOK_COLORS[item.color ?? 'slate'].fill }} />}
          <span className="name">{item.name}</span>
        </a>
        <Menu label={`${item.name} options`} face={<Ellipsis />}>{options(item)}</Menu>
      </div>
      {open && folders.length > 0 && (
        <ul>{folders.map((f) => <Branch key={f.id} library={library} item={f} current={current} options={options} onPick={onPick} />)}</ul>
      )}
    </li>
  );
}

function Cover({ item }: { item: Item }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let last = '';
    let gone = false;
    const show = () => void loadCover(item.id).then((blob) => {
      if (gone || !blob) return;
      URL.revokeObjectURL(last);
      setUrl(last = URL.createObjectURL(blob));
    }).catch(console.warn);
    show();
    const stop = onCover(item.id, show);
    return () => {
      gone = true;
      stop();
      URL.revokeObjectURL(last);
    };
  }, [item.id]);
  return <span className={`cover ${item.type}`}>{url ? <img src={url} alt="" /> : <span className="plain" />}</span>;
}

function Trash({ library, onAsk }: { library: Library; onAsk: (ask: Ask) => void }) {
  const items = library.trash();
  return (
    <>
      <header className="content-head">
        <h1><a className="up icon" aria-label="Back" href={pathTo({ at: 'home' })}><ChevronLeft /></a>Trash</h1>
        {items.length > 0 && <div className="head-actions"><button onClick={() => onAsk({ what: 'empty' })}>Empty trash…</button></div>}
      </header>
      {items.length ? (
        <ul className="rows">
          {items.map((i) => (
            <li key={i.id}>
              <ItemIcon item={i} /><span className="name">{i.name}</span><span className="note">Deleted {when(i.trashed!)}</span>
              <button onClick={() => library.restore(i.id)}><RotateCcw />Restore</button>
              <button onClick={() => onAsk({ what: 'destroy', item: i })}>Delete…</button>
            </li>
          ))}
        </ul>
      ) : <div className="empty"><p>The trash is empty.</p></div>}
    </>
  );
}

function Results({ library, items, query }: { library: Library; items: Item[]; query: string }) {
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let old = false;
    setHits(null);
    const timer = setTimeout(() => {
      searchPages(library, storage, query).then((h) => { if (!old) setHits(h); }, (e) => { if (!old) setProblem(say(e)); });
    }, 200);
    return () => { old = true; clearTimeout(timer); };
  }, [query]);
  const words = searchWords(query);
  const named = items.filter((i) => words.every((w) => i.name.toLowerCase().includes(w)) && !library.isTrashed(i.id)).slice(0, 20);
  return (
    <>
      <header className="content-head"><h1>Results for “{query.trim()}”</h1></header>
      {problem && <p role="alert">{problem}</p>}
      {named.length > 0 && (
        <ul className="rows">
          {named.map((i) => (
            <li key={i.id}><a href={pathTo(i.type === 'folder' ? { at: 'folder', id: i.id } : { at: 'note', id: i.id })}>
              <ItemIcon item={i} /><span className="name">{i.name}</span>
              <span className="note">{library.path(i.id).map((f) => f.name).join(' / ')}</span>
            </a></li>
          ))}
        </ul>
      )}
      {hits && hits.length > 0 && (
        <ul className="rows hits">
          {hits.map((h) => (
            <li key={h.item.id + h.page + h.source}><a href={pathTo({ at: 'note', id: h.item.id, page: h.page, find: query.trim() })}>
              <ItemIcon item={h.item} />
              <span className="hit"><span className="name">{h.item.name}{h.number ? `, page ${h.number}` : ''}</span>
                <span className="snippet">{h.before}<mark>{h.match}</mark>{h.after}</span></span>
            </a></li>
          ))}
        </ul>
      )}
      {hits && !hits.length && !named.length && <div className="empty"><p>Nothing found. Search looks at names, typed text and the words in PDFs, but not at handwriting.</p></div>}
    </>
  );
}
