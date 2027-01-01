import {
  ChevronDown, ChevronLeft, ChevronRight, Ellipsis, FileUp, Folder, FolderPlus, House, NotebookText, Plus, RotateCcw, Search,
  Settings as Gear, StickyNote, Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import darkLogo from '../assets/logo-on-dark.svg';
import logo from '../assets/logo.svg';
import { NOTEBOOK_COLORS, type Item, type Library, type NotebookColor } from '../library/library.ts';
import { newPage } from '../pages/note-doc.ts';
import { storage } from '../storage/index.ts';
import { colorOf, Cover } from './Cover.tsx';
import { ItemIcon, MoveDialog } from './dialogs.tsx';
import { HomeView } from './HomeView.tsx';
import { ConfirmDialog, Menu, NameDialog, say } from './kit.tsx';
import { go, pathTo, type Route } from './router.ts';
import { SearchDialog } from './SearchDialog.tsx';
import { change, getSettings, useSettings, type Sort } from './settings.ts';
import { SettingsView } from './SettingsView.tsx';
import { pdfState, SyncButton, SyncRow, useSync } from './sync-ui.tsx';
import { ago, capital } from './when.ts';

type Ask =
  | { what: 'notebook' }
  | { what: 'folder'; parent: string }
  | { what: 'rename' | 'move' | 'destroy'; item: Item }
  | { what: 'empty' };

const SORTS: { id: Sort; name: string; by: (a: Item, b: Item) => number }[] = [
  { id: 'changed', name: 'Last edited first', by: (a, b) => b.changed - a.changed },
  { id: 'created', name: 'Newest first', by: (a, b) => b.created - a.created },
  { id: 'name', name: 'By name', by: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) },
];

export function LibraryView({ library, route }: { library: Library; route: Route }) {
  const [searching, setSearching] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState('');
  const syncing = useSync();
  const folder = route.at === 'folder' && !library.isTrashed(route.id) ? library.get(route.id) : undefined;
  const { sort } = useSettings();
  /** Where a note made outside any folder goes: beside the latest one. */
  const usual = folder?.id ?? library.recent()[0]?.parent ?? library.notebooks()[0]?.id;
  const close = () => setAsk(null);

  const create = (parent: string | undefined, name = 'Untitled note') => {
    if (!parent) return setAsk({ what: 'notebook' });
    const { paper, size } = getSettings();
    library.addNote(parent, name, [newPage(paper, size)])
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

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setSearching(true);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const pickPdfs = () => (usual ? picker.current!.click() : setAsk({ what: 'notebook' }));
  const actions = (
    <>
      <button className="lined" disabled={!!adding} onClick={pickPdfs}><FileUp />Add PDF</button>
      <button className="main" onClick={() => create(usual)}><Plus />New note</button>
    </>
  );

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
  if (route.at === 'settings') content = <SettingsView library={library} section={route.section} />;
  else if (route.at === 'trash') content = <Trash library={library} onAsk={setAsk} />;
  else if (folder) {
    const inside = library.inside(folder.id);
    const folders = inside.filter((i) => i.type === 'folder');
    const order = SORTS.find((o) => o.id === sort) ?? SORTS[0]!;
    const notes = inside.filter((i) => i.type !== 'folder').sort(order.by);
    content = (
      <>
        <header className="content-head">
          {folder.parent !== null && (
            <nav aria-label="Folders above this one">
              {library.path(folder.id).map((f) => <a key={f.id} href={pathTo({ at: 'folder', id: f.id })}>{f.name}<ChevronRight /></a>)}
            </nav>
          )}
          <h1 className="place"><a className="up icon" aria-label="Back" href={pathTo(folder.parent ? { at: 'folder', id: folder.parent } : { at: 'notebooks' })}><ChevronLeft /></a>
            <Spine color={colorOf(library, folder)} /><span>{folder.name}</span></h1>
          <div className="head-actions">
            <button className="lined" onClick={() => setAsk({ what: 'folder', parent: folder.id })}><FolderPlus />New folder</button>
            {actions}
          </div>
        </header>
        {folders.length > 0 && (
          <ul className="folders">
            {folders.map((f) => (
              <li key={f.id}>
                <a href={pathTo({ at: 'folder', id: f.id })} style={{ '--c': colorOf(library, f) } as CSSProperties}>
                  <Folder />{f.name}<span className="note">{library.count(f.id)}</span>
                </a>
                <Menu label={`${f.name} options`} face={<Ellipsis />}>{options(f)}</Menu>
              </li>
            ))}
          </ul>
        )}
        {notes.length > 0 && (
          <div className="notes-head">
            <h2>Notes</h2>
            <Menu label="Order of the notes" className="sort" face={<>{order.name}<ChevronDown /></>}>
              {(closeMenu) => SORTS.map((o) => <button key={o.id} className="row" aria-pressed={o.id === order.id} onClick={() => { closeMenu(); change({ sort: o.id }); }}>{o.name}</button>)}
            </Menu>
          </div>
        )}
        <ul className="notes">
          {notes.map((n) => (
            <li key={n.id}>
              <a href={pathTo({ at: 'note', id: n.id })}>
                <Cover item={n} badge />
                <span className="name">{n.name}</span>
              </a>
              <div className="under"><span className="note">{pdfState(n, syncing) || (n.type === 'pdf' ? `PDF, ${ago(sort === 'created' ? n.created : n.changed)}` : capital(ago(sort === 'created' ? n.created : n.changed)))}</span>
                <Menu label={`${n.name} options`} face={<Ellipsis />}>{options(n)}</Menu></div>
            </li>
          ))}
        </ul>
        {!inside.length && (
          <div className="empty">
            <p>This {folder.parent ? 'folder' : 'notebook'} is empty.</p>
            <button className="main" onClick={() => create(folder.id)}><StickyNote />Write your first note here</button>
            <button className="lined" disabled={!!adding} onClick={pickPdfs}><FileUp />Add a PDF</button>
          </div>
        )}
      </>
    );
  } else {
    content = <HomeView library={library} options={options} actions={actions} onNotebook={() => setAsk({ what: 'notebook' })} />;
  }

  const here = (at: Route['at']) => (route.at === at ? 'page' as const : undefined);
  const home = route.at === 'home';
  const tab = (now: boolean, Face: typeof House, name: string, to: Route) => (
    <a aria-current={now ? 'page' : undefined} href={pathTo(to)}><span><Face /></span>{name}</a>
  );

  return (
    <div className={`library at-${route.at}`}>
      <aside className="sidebar">
        <a className="brand" href={pathTo({ at: 'home' })} aria-label="NoteSparrow, home"><img className="on-light" src={logo} alt="" /><img className="on-dark" src={darkLogo} alt="" /></a>
        <button className="search-button" onClick={() => setSearching(true)}><Search />Search<span className="key">Ctrl K</span></button>
        <a className="row home-row" aria-current={home ? 'page' : undefined} href={pathTo({ at: 'home' })}><House />Home</a>
        <nav aria-label="Notebooks">
          <div className="tree-head"><h2>Notebooks</h2><button className="icon" aria-label="New notebook" title="New notebook" onClick={() => setAsk({ what: 'notebook' })}><Plus /></button></div>
          <ul className="tree">
            {library.notebooks().map((n) => <Branch key={n.id} library={library} item={n} current={folder?.id} options={options} />)}
          </ul>
        </nav>
        <div className="sidebar-foot">
          <SyncRow on={route.at === 'settings' && route.section === 'sync'} />
          <a className="row" aria-current={here('trash')} href={pathTo({ at: 'trash' })}><Trash2 />Trash</a>
          <a className="row gear-row" aria-current={route.at === 'settings' && route.section !== 'sync' ? 'page' : undefined} href={pathTo({ at: 'settings' })}><Gear />Settings</a>
        </div>
      </aside>
      <main className="content"
        onDragOver={(e) => { if (usual && e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDrop={(e) => {
          if (!usual || !e.dataTransfer.files.length) return;
          e.preventDefault();
          if (!adding) void addPdfs([...e.dataTransfer.files], usual);
        }}>
        {home && <div className="phone-top"><img className="on-light" src={logo} alt="NoteSparrow" /><img className="on-dark" src={darkLogo} alt="NoteSparrow" /><SyncButton library={library} /></div>}
        {content}
      </main>
      {(home || folder) && <button className="main round" aria-label="New note" title="New note" onClick={() => create(usual)}><Plus /></button>}
      <nav className="tabbar" aria-label="Main">
        {tab(home, House, 'Home', { at: 'home' })}
        {tab(route.at === 'notebooks' || route.at === 'folder' || route.at === 'trash', NotebookText, 'Notebooks', { at: 'notebooks' })}
        <button onClick={() => setSearching(true)}><span><Search /></span>Search</button>
        {tab(route.at === 'settings', Gear, 'Settings', { at: 'settings' })}
      </nav>
      <input ref={picker} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => {
        const files = [...e.target.files!];
        e.target.value = '';
        if (files.length && usual) void addPdfs(files, usual);
      }} />
      {searching && <SearchDialog library={library} onClose={() => setSearching(false)} onPdf={pickPdfs} onNote={(name) => create(usual, name || undefined)} />}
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

function Branch({ library, item, current, options }: {
  library: Library; item: Item; current?: string; options: (item: Item) => (close: () => void) => ReactNode;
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
        <a href={pathTo({ at: 'folder', id: item.id })}>
          {item.parent === null && <Spine color={colorOf(library, item)} />}
          <span className="name">{item.name}</span>
        </a>
        <Menu label={`${item.name} options`} face={<Ellipsis />}>{options(item)}</Menu>
      </div>
      {open && folders.length > 0 && (
        <ul>{folders.map((f) => <Branch key={f.id} library={library} item={f} current={current} options={options} />)}</ul>
      )}
    </li>
  );
}

/** A notebook seen standing on a shelf. */
const Spine = ({ color }: { color: string }) => <span className="spine" style={{ '--c': color } as CSSProperties} />;

function Trash({ library, onAsk }: { library: Library; onAsk: (ask: Ask) => void }) {
  const items = library.trash();
  return (
    <>
      <header className="content-head">
        <h1><a className="up icon" aria-label="Back" href={pathTo({ at: 'notebooks' })}><ChevronLeft /></a>Trash</h1>
        {items.length > 0 && <div className="head-actions"><button className="lined" onClick={() => onAsk({ what: 'empty' })}>Empty trash…</button></div>}
      </header>
      {items.length ? (
        <ul className="rows">
          {items.map((i) => (
            <li key={i.id}>
              <ItemIcon item={i} /><span className="name">{i.name}</span><span className="note">Deleted {ago(i.trashed!)}</span>
              <button className="lined" onClick={() => library.restore(i.id)}><RotateCcw />Restore</button>
              <button className="lined" onClick={() => onAsk({ what: 'destroy', item: i })}>Delete…</button>
            </li>
          ))}
        </ul>
      ) : <div className="empty"><p>The trash is empty.</p></div>}
    </>
  );
}
