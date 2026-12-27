import {
  ChevronLeft, Copy, CopyPlus, EllipsisVertical, FilePlus2, Files, Fullscreen, Hand, Link2, Minus, Plus, Redo2,
  ClipboardPaste, FileDown, Search, SquareDashed, Trash2, Undo2,
} from 'lucide-react';
import type { JSONContent } from '@tiptap/react';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Box, View } from '../ink/geometry.ts';
import { PageView, type Tool } from '../ink/page-view.ts';
import type { Item, Library } from '../library/library.ts';
import { DEFAULT_PAPER, newPage, type Page } from '../pages/note-doc.ts';
import { isCanvas, PAGE_SIZES, type PageSize } from '../pages/paper.ts';
import { Session } from '../pages/session.ts';
import type { PdfPages } from '../pdf/pdf-pages.ts';
import { quiet } from '../pdf/quiet.ts';
import { storage } from '../storage/index.ts';
import { ExportDialog } from './ExportDialog.tsx';
import { FindPanel } from './FindPanel.tsx';
import { copied, GoDialog, LinkDialog, linkTo, PaperDialog, type PageLink } from './dialogs.tsx';
import { Menu, say } from './kit.tsx';
import { PagesPanel } from './PagesPanel.tsx';
import { go, pathTo, type Route } from './router.ts';
import { change, getSettings, useSettings } from './settings.ts';
import { lineOf, onLines, TextBar, TextBoxes, type Focused } from './TextBoxes.tsx';
import { PdfOnItsWay, SyncButton, useSync } from './sync-ui.tsx';
import { drawPage, loadCover, saveCover } from './thumbs.ts';
import { colorsFor, Swatches, ToolTray } from './ToolTray.tsx';

type NoteRoute = Extract<Route, { at: 'note' }>;

const PLACES = 'notesparrow.places';
const places = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(PLACES) ?? '{}');
  } catch {
    return {};
  }
};

/** Opens the note, then shows it. */
export function EditorView({ library, item, route }: { library: Library; item: Item; route: NoteRoute }) {
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let closed = false;
    Session.open(item.id, library, storage).then(
      (s) => { if (!closed) setSession(s); },
      (error) => { console.error(error); if (!closed) setProblem(say(error)); },
    );
    return () => { closed = true; };
  }, []);
  if (problem) {
    return (
      <main className="problem" role="alert">
        <h1>“{item.name}” could not be opened</h1>
        <p>Nothing has been changed or deleted.</p>
        <p className="detail">{problem}</p>
        <button className="main" onClick={() => go({ at: 'folder', id: item.parent! })}>Back to the notebook</button>
      </main>
    );
  }
  return session && <OpenNote library={library} item={item} route={route} session={session} />;
}

function OpenNote({ library, item, route, session }: { library: Library; item: Item; route: NoteRoute; session: Session }) {
  const stage = useRef<HTMLElement>(null);
  const [view, setView] = useState<PageView | null>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [held, setHeld] = useState(false);
  const [near, setNear] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [selected, setSelected] = useState<Box | null>(null);
  const [focused, setFocused] = useState<Focused | null>(null);
  const [dialog, setDialog] = useState<'paper' | 'link' | 'go' | 'export' | null>(null);
  const [find, setFind] = useState<string | null>(route.find ?? null);
  const [pdf, setPdf] = useState<PdfPages | null>(null);
  const pdfNow = useRef<PdfPages | null>(null);
  const [absent, setAbsent] = useState(false);
  const { missing } = useSync();
  const lastCover = useRef<Promise<unknown>>(Promise.resolve());
  const [notice, setNotice] = useState('');
  const [, relaid] = useReducer((n: number) => n + 1, 0);
  const fresh = useRef(new Map<string, JSONContent | null>());
  const paused = useRef(false);
  /** A page to show as soon as it has its place. */
  const goingTo = useRef('');
  const zoom = useRef<HTMLSpanElement>(null);
  const settings = useSettings();
  useSyncExternalStore(session.subscribe, () => session.version);
  const pages = session.list;
  const pagesNow = useRef(pages);
  pagesNow.current = pages;
  const { history } = session;

  // ------------------------------------------------------------- the pages

  useLayoutEffect(() => {
    const v = new PageView(stage.current!, {
      need: (id) => void session.page(id).then((page) => v.setStrokes(id, page.strokes())).catch((error) => setNotice(say(error))),
      change: (changes) => session.changeInk(changes),
      onView: ({ scale }: View) => { if (zoom.current) zoom.current.textContent = `${Math.round(scale * 100)}%`; },
      onCurrentPage: setCurrent,
      onNear: setNear,
      onSelection: setSelected,
      onHeld: setHeld,
      onTap: (id, x, y) => {
        const page = pagesNow.current.find((p) => p.id === id);
        if (page) addText(page, x, y - lineOf(page) / 2);
      },
      onReadings: import.meta.env.TAURI_ENV_DEBUG === 'true'
        // Lets a test build be checked for lost pen points over USB.
        ? (readings) => Object.assign(window, { lastStroke: readings }) : undefined,
    });
    const late = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const showLate = () => {
      if (v.occupied) {
        timer = setTimeout(showLate, 100);
        return;
      }
      for (const id of late) v.setStrokes(id, session.pages.get(id)!.strokes());
      late.clear();
    };
    session.onInk = (id, strokes, remote) => {
      if (!remote) return v.setStrokes(id, strokes);
      // Ink from another device must not disturb the stroke that is being made.
      late.add(id);
      clearTimeout(timer);
      showLate();
    };
    setView(v);
    return () => {
      session.onInk = () => {};
      clearTimeout(timer);
      v.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    view?.setPages(pages);
    if (goingTo.current) view?.goTo(goingTo.current);
    goingTo.current = '';
    relaid();
  }, [view, pages]);

  useEffect(() => {
    if (!view) return;
    const page = route.page ?? places()[item.id];
    if (page) view.goTo(page);
    if (route.find) setFind(route.find);
  }, [view, route]);

  useEffect(() => {
    if (current) localStorage.setItem(PLACES, JSON.stringify({ ...places(), [item.id]: current }));
  }, [current]);

  useEffect(() => {
    if (!view) return;
    Object.assign(view, {
      tool, eraser: settings.eraser, fingerDraws: settings.fingerDraws,
      pen: settings.pens[settings.pen] ?? settings.pens[0],
    });
    if (tool !== 'lasso') view.clearSelection();
  }, [view, tool, settings]);

  // Keep the library's picture of the first page up to date.
  useEffect(() => {
    const cover = async () => {
      void session.index();
      const first = session.note.pages()[0];
      if (!first || (!session.changed && await loadCover(item.id))) return;
      const behind = first.pdf ? await pdfNow.current?.small(first.pdf, 480) : undefined;
      if (first.pdf && !behind) return;
      session.changed = false;
      const canvas = document.createElement('canvas');
      drawPage(canvas, first, await session.page(first.id), 480, behind);
      await saveCover(item.id, canvas);
    };
    const save = () => { lastCover.current = cover().catch(console.error); };
    const hidden = () => { if (document.hidden) save(); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      save();
    };
  }, []);

  useEffect(() => {
    if (!view) return;
    quiet.needed = () => view.busy;
    const { file } = item;
    if (!file) return;
    let closed = false;
    storage.hasFile(file).then(async (here) => {
      if (closed) return;
      setAbsent(!here);
      if (!here) return;
      const { PdfPages } = await import('../pdf/pdf-pages.ts');
      const opened = await PdfPages.open(file, storage);
      if (closed) return opened.close();
      opened.onReady = (id) => view.pageReady(id);
      opened.writing = () => view.writing;
      pdfNow.current = opened;
      view.setBacking(opened);
      setPdf(opened);
    }).catch((error) => {
      console.error(error);
      if (!closed) setNotice(`The PDF’s pages could not be shown: ${say(error)}`);
    });
    return () => {
      closed = true;
      quiet.needed = () => false;
      const last = pdfNow.current;
      // The cover may still need it.
      void lastCover.current.finally(() => last?.close());
    };
  }, [view, item.file && missing.has(item.file)]);

  // ------------------------------------------------------------------ text

  const addText = (page: Page, x: number, y: number, content: JSONContent | null = null) => {
    void session.page(page.id).then((doc) => {
      const at = Math.min(x, page.w - 80);
      const width = Math.min(420, page.w - at - 24);
      history.step(() => fresh.current.set(doc.addBox(at, onLines(page, y), Math.max(80, width)), content));
      relaid();
    });
  };

  const addLink = (link: PageLink) => {
    const content: JSONContent = [
      { type: 'text', text: link.label, marks: [{ type: 'link', attrs: { href: link.href } }] },
      { type: 'text', text: ' ' },
    ] as unknown as JSONContent;
    if (focused) {
      focused.editor.chain().focus().insertContent(content).run();
      return;
    }
    const at = view?.middle();
    const page = pages.find((p) => p.id === at?.page);
    if (!at || !page) return;
    setTool('text');
    addText(page, Math.max(24, at.x - 160), at.y, content);
  };

  const openLink = () => {
    paused.current = true;
    setDialog('link');
  };

  /** Follow a link, so that Back returns to this very page. */
  const currentNow = useRef('');
  currentNow.current = current;
  useEffect(() => {
    const follow = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest('a[href^="#/note/"]');
      if (!link) return;
      e.preventDefault();
      window.history.replaceState(null, '', pathTo({ at: 'note', id: item.id, page: currentNow.current }));
      location.hash = link.getAttribute('href')!;
    };
    view?.overlay.addEventListener('click', follow);
    return () => view?.overlay.removeEventListener('click', follow);
  }, [view]);

  // -------------------------------------------------------------- keyboard

  useEffect(() => {
    if (!view) return;
    const typing = (e: Event) => (e.target as HTMLElement).closest?.('input, textarea, dialog') !== null;
    const inText = (e: Event) => (e.target as HTMLElement).closest?.('[contenteditable]') !== null;
    const key = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase();
      const act = (work: () => void) => {
        e.preventDefault();
        e.stopPropagation();
        work();
      };
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z') return act(() => (e.shiftKey ? history.redo() : history.undo()));
        if (k === 'y') return act(() => history.redo());
        if (k === '=' || k === '+') return act(() => view.zoomBy(1.25));
        if (k === '-') return act(() => view.zoomBy(0.8));
        if (k === '0') return act(() => view.fit());
        if (k === 'f') return act(() => setFind((now) => now ?? ''));
        if (inText(e)) return;
        if (k === 'c') return act(() => view.copySelection());
        if (k === 'x') return act(() => { view.copySelection(); view.deleteSelection(); });
        if (k === 'v') return act(() => { setTool('lasso'); view.paste(); });
        if (k === 'd') return act(() => view.duplicateSelection());
        return;
      }
      if (k === 'escape') return inText(e) ? act(() => (e.target as HTMLElement).blur()) : view.clearSelection();
      if (inText(e) || e.altKey) return;
      const tools: Record<string, Tool> = { p: 'pen', e: 'eraser', l: 'lasso', t: 'text', s: 'shape' };
      if (tools[k]) return act(() => setTool(tools[k]!));
      if (k === 'delete' || k === 'backspace') return act(() => view.deleteSelection());
      if (k === 'pagedown' || k === ' ') return act(() => view.panBy(0, view.height * 0.85));
      if (k === 'pageup') return act(() => view.panBy(0, -view.height * 0.85));
      if (k === 'arrowdown') return act(() => view.panBy(0, 80));
      if (k === 'arrowup') return act(() => view.panBy(0, -80));
      if (k === 'home') return act(() => view.goTo(pagesNow.current[0]!.id));
      if (k === 'end') return act(() => view.goTo(pagesNow.current.at(-1)!.id));
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [view]);

  // ----------------------------------------------------------------- pages

  const page = pages.find((p) => p.id === current) ?? pages[0];
  const last = pages.at(-1);
  const number = page ? pages.indexOf(page) + 1 : 1;

  const addPage = (after?: Page) => {
    const like = after ?? last;
    const paper = like && !like.pdf ? like.paper : getSettings().paper;
    const { w, h } = like ?? PAGE_SIZES[getSettings().size];
    history.step(() => { [goingTo.current] = session.note.insert([{ w, h, paper }], after?.id) as [string]; });
  };

  const removePage = (id: string) => {
    history.step(() => session.note.remove(id));
    setNotice('Page deleted. Undo brings it back.');
  };

  const setPaper = (paper: Page['paper'], size: PageSize, all: boolean) => {
    change({ paper, size });
    const chosen = (all ? pages : [page!]).filter((p) => !p.pdf);
    const { w, h } = newPage(paper, size);
    history.step(() => session.note.set(chosen.map((p) => p.id), { paper, w, h }));
  };

  const copyLink = (p: Page) => {
    copied.link = linkTo(item, p, pages.indexOf(p) + 1, pages.length);
    setNotice('Link copied. Add it to any note with “Link to a page”.');
  };

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const place = last && view?.place(last.id);
  const sizeNow = page && (Object.keys(PAGE_SIZES) as PageSize[]).find((s) => PAGE_SIZES[s].w === page.w && PAGE_SIZES[s].h === page.h);

  return (
    <div className={`editor tool-${tool} ${settings.showPages ? 'with-pages' : ''} ${find !== null ? 'with-find' : ''}`}>
      <header className="top-bar">
        <div className="title">
          <button className="icon" aria-label="Back to the notebook" title="Back to the notebook" onClick={() => go({ at: 'folder', id: item.parent! })}><ChevronLeft /></button>
          <input aria-label="Name" key={item.name} defaultValue={item.name} maxLength={200}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = item.name;
              else if (name !== item.name) library.update(item.id, { name });
            }} />
        </div>
        <ToolTray tool={tool} held={held} onTool={setTool} />
        <div className="right">
          <SyncButton library={library} />
          <button className="icon" aria-label="Undo" title="Undo" disabled={!history.canUndo} onClick={() => history.undo()}><Undo2 /></button>
          <button className="icon" aria-label="Redo" title="Redo" disabled={!history.canRedo} onClick={() => history.redo()}><Redo2 /></button>
          <button className="icon" aria-label="Find" title="Find" aria-pressed={find !== null} onClick={() => setFind(find === null ? '' : null)}><Search /></button>
          <button className="icon" aria-label="Pages" title="Pages" aria-pressed={settings.showPages} onClick={() => change({ showPages: !settings.showPages })}><Files /></button>
          <Menu label="More" face={<EllipsisVertical />}>
            {(close) => {
              const row = (Face: typeof Plus, name: string, act: () => void, off = false) => (
                <button className="row" disabled={off} onClick={() => { close(); act(); }}><Face />{name}</button>
              );
              return (
                <>
                  {row(FilePlus2, 'Add a page here', () => addPage(page), !!page && isCanvas(page))}
                  {row(SquareDashed, 'Paper…', () => setDialog('paper'), !page || !!page.pdf)}
                  {row(Link2, 'Link to a page…', openLink)}
                  {row(Copy, 'Copy link to this page', () => page && copyLink(page))}
                  {row(ClipboardPaste, 'Paste ink', () => { setTool('lasso'); view?.paste(); }, !view?.canPaste)}
                  {row(FileDown, 'Save as PDF…', () => setDialog('export'), absent)}
                  <label className="row switch"><Hand />Draw with a finger
                    <input type="checkbox" checked={settings.fingerDraws} onChange={(e) => change({ fingerDraws: e.target.checked })} />
                  </label>
                </>
              );
            }}
          </Menu>
        </div>
      </header>

      {settings.showPages && (
        <PagesPanel session={session} pages={pages} current={current} pdf={pdf} onGo={(id) => view?.goTo(id)} onClose={() => change({ showPages: false })}
          menu={(p, close) => {
            const at = pages.indexOf(p);
            const row = (name: string, act: () => void, off = false) => (
              <button className="row" disabled={off} onClick={() => { close(); act(); }}>{name}</button>
            );
            return (
              <>
                {row('Add a page below', () => addPage(p), isCanvas(p))}
                {row('Move up', () => history.step(() => session.note.move(p.id, -1)), at === 0)}
                {row('Move down', () => history.step(() => session.note.move(p.id, 1)), at === pages.length - 1)}
                {row('Copy link to this page', () => copyLink(p))}
                {row('Delete page', () => removePage(p.id), pages.length === 1)}
              </>
            );
          }} />
      )}

      {find !== null && view && (
        <FindPanel session={session} pages={pages} view={view} pdf={pdf} near={near} start={find} onClose={() => setFind(null)} />
      )}

      <main ref={stage} className="stage" aria-label="Pages to write on" />

      {absent && <PdfOnItsWay file={item.file!} />}

      {view && createPortal(
        <>
          {pages.filter((p) => near.includes(p.id)).map((p) => (
            <TextBoxes key={p.id} view={view} page={p} session={session} editable={tool === 'text' && !held}
              fresh={fresh.current} paused={paused} onFocus={setFocused} />
          ))}
          {last && place && !isCanvas(last) && (
            <div className="add-page" style={{ left: place.x, top: place.y + last.h, width: last.w }}>
              <button onClick={() => addPage()}><Plus />Add page</button>
            </div>
          )}
          {selected && (
            <div className="selection-bar" style={{ left: (selected.x0 + selected.x1) / 2, top: selected.y1 }} role="toolbar" aria-label="Selected ink">
              <Menu label="Change colour" align="center" face={<span className="rainbow" />}>
                {(close) => <Swatches colors={colorsFor('ballpoint')} onChange={(c) => { view.recolorSelection(c); close(); }} />}
              </Menu>
              <button className="icon" aria-label="Copy" title="Copy" onClick={() => { view.copySelection(); setNotice('Copied. Paste it from the More menu.'); }}><Copy /></button>
              <button className="icon" aria-label="Duplicate" title="Duplicate" onClick={() => view.duplicateSelection()}><CopyPlus /></button>
              <button className="icon" aria-label="Delete" title="Delete" onClick={() => view.deleteSelection()}><Trash2 /></button>
            </div>
          )}
        </>, view.overlay)}

      {focused && (
        <TextBar focused={focused} history={history} onLink={openLink} onDelete={() => {
          const { page: p, id } = focused;
          setFocused(null);
          history.step(() => session.pages.get(p)!.removeBox(id));
        }} />
      )}

      <div className="corner">
        <button className="count" aria-label={`Page ${number} of ${pages.length}. Go to a page`} title="Go to a page" onClick={() => setDialog('go')}>{number} / {pages.length}</button>
        <span className="zoom">
          <button className="icon" aria-label="Zoom out" title="Zoom out" onClick={() => view?.zoomBy(0.8)}><Minus /></button>
          <span ref={zoom}>100%</span>
          <button className="icon" aria-label="Zoom in" title="Zoom in" onClick={() => view?.zoomBy(1.25)}><Plus /></button>
          <button className="icon" aria-label="Fit page to screen" title="Fit page to screen" onClick={() => view?.fit()}><Fullscreen /></button>
        </span>
      </div>

      {notice && <p className="notice" role="status">{notice}</p>}
      {dialog === 'paper' && page && (
        <PaperDialog paper={page.paper ?? DEFAULT_PAPER} size={sizeNow ?? 'a4'} only={pages.length === 1} onDone={setPaper} onClose={() => setDialog(null)} />
      )}
      {dialog === 'export' && <ExportDialog item={item} session={session} pdf={pdf} onClose={() => setDialog(null)} />}
      {dialog === 'go' && <GoDialog number={number} count={pages.length} onDone={(n) => view?.goTo(pages[n - 1]!.id)} onClose={() => setDialog(null)} />}
      {dialog === 'link' && (
        <LinkDialog library={library} onPick={addLink} onClose={() => {
          paused.current = false;
          setDialog(null);
        }} />
      )}
    </div>
  );
}
