import {
  ChevronLeft, ClipboardPaste, Copy, CopyPlus, EllipsisVertical, FileDown, FilePlus2, Files, Fullscreen, Hand, Maximize,
  Minimize, Minus, Plus, Redo2, Search, SquareDashed, Tags, Trash2, Undo2,
} from 'lucide-react';
import type { JSONContent } from '@tiptap/react';
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Box, View } from '../ink/geometry.ts';
import { PageView, type Tool } from '../ink/page-view.ts';
import type { Item, Library } from '../library/library.ts';
import { USER } from '../pages/history.ts';
import { DEFAULT_PAPER, newPage, type Page } from '../pages/note-doc.ts';
import { gapOf, isCanvas, PAGE_SIZES, type PageSize } from '../pages/paper.ts';
import { Session } from '../pages/session.ts';
import { makeSpace } from '../pages/space.ts';
import type { Template } from '../pages/templates.ts';
import type { PdfPages } from '../pdf/pdf-pages.ts';
import { quiet } from '../pdf/quiet.ts';
import { storage } from '../storage/index.ts';
import { placeOf } from './Cover.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { FindPanel } from './FindPanel.tsx';
import {
  copied, GoDialog, LinkDialog, linkTo, PaperDialog, TemplateDialog, WebLinkDialog, type PageLink,
} from './dialogs.tsx';
import { dateNow, InsertMenu, timeNow, type Inserts } from './InsertMenu.tsx';
import { Menu, say, Switch } from './kit.tsx';
import { openOutside } from './outside.ts';
import { PagesPanel } from './PagesPanel.tsx';
import { PictureFrame } from './PictureFrame.tsx';
import { PictureLayer, picturesOn, preparePicture } from './pictures.ts';
import { keepPlace, placeIn } from './places.ts';
import { go, pathTo, type Route } from './router.ts';
import { change, getSettings, useSettings } from './settings.ts';
import { TagsPanel } from './TagsPanel.tsx';
import { insertTable, tableOf, textSchema, type Picked } from './text-kit.ts';
import { TextBar } from './TextBar.tsx';
import { onShade } from './theme.ts';
import { lined, lineOf, onLines, TextBoxes, type Focused } from './TextBoxes.tsx';
import { PdfOnItsWay, SyncButton, useSync } from './sync-ui.tsx';
import { COVER_WIDTH, loadCover, saveCovers } from './thumbs.ts';
import { colorsFor, Swatches, ToolTray } from './ToolTray.tsx';

type NoteRoute = Extract<Route, { at: 'note' }>;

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
  const [painter, setPainter] = useState<Picked | null>(null);
  const [dialog, setDialog] = useState<'paper' | 'link' | 'web-link' | 'template' | 'go' | 'export' | null>(null);
  /** The picture that has a frame around it. */
  const [picked, setPicked] = useState<{ page: string; id: string } | null>(null);
  const [layer, setLayer] = useState<PictureLayer | null>(null);
  const [tags, setTags] = useState(false);
  const [full, setFull] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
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
  const toolNow = useRef(tool);
  toolNow.current = tool;

  // ------------------------------------------------------------- the pages

  useLayoutEffect(() => {
    const v = new PageView(stage.current!, {
      need: (id) => void session.page(id).then((page) => v.setStrokes(id, page.strokes())).catch((error) => setNotice(say(error))),
      change: (changes) => session.changeInk(changes),
      onView: ({ scale }: View) => { if (zoom.current) zoom.current.textContent = `${Math.round(scale * 100)}%`; },
      onCurrentPage: setCurrent,
      onNear: setNear,
      onSelection: (box) => {
        setSelected(box);
        if (box) setPicked(null);
      },
      onPick: (id, x, y) => {
        const hit = session.pages.get(id)?.pictures().findLast((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
        setPicked(hit ? { page: id, id: hit.id } : null);
      },
      onSpace: (id, y, by) => {
        const page = pagesNow.current.find((p) => p.id === id);
        const doc = session.pages.get(id);
        if (!page || !doc) return;
        let moved = 0;
        history.step(() => { moved = makeSpace(doc, page, y, by, lined(page) ? lineOf(page) : null); });
        if (moved) v.setStrokes(id, doc.strokes());
        else setNotice(by > 0 ? 'There is no room left on this page. Add a page for more.' : 'There is nothing to move up here.');
        setTool(before.current);
      },
      onHeld: setHeld,
      onTap: (id, x, y) => {
        const page = pagesNow.current.find((p) => p.id === id);
        if (page) addText(page, x, y - lineOf(page) / 2);
      },
      onReadings: import.meta.env.TAURI_ENV_DEBUG === 'true'
        // Lets a test build be checked for lost pen points over USB.
        ? (readings) => Object.assign(window, { lastStroke: readings }) : undefined,
    });
    const pictures = new PictureLayer(storage, (id) => session.pages.get(id), (id) => v.pageReady(id));
    v.pictures = pictures;
    session.onPictures = (id) => v.pageReady(id);
    setLayer(pictures);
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
      session.onPictures = () => {};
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
    const page = route.page ?? placeIn(item.id);
    if (page) view.goTo(page);
    if (route.find) setFind(route.find);
  }, [view, route]);

  useEffect(() => {
    if (current) keepPlace(item.id, current);
  }, [current]);

  useEffect(() => {
    if (!view) return;
    Object.assign(view, {
      tool, figure: settings.shape, eraser: settings.eraser, fingerDraws: settings.fingerDraws,
      buttonErases: settings.buttonErases, straightens: settings.straightens,
      pen: settings.pens[settings.pen] ?? settings.pens[0],
    });
    if (tool === 'lasso') return;
    view.clearSelection();
    setPicked(null);
  }, [view, tool, settings]);

  useEffect(() => onShade(() => view?.refresh()), [view]);

  // Keep the library's picture of the first page up to date.
  useEffect(() => {
    const cover = async () => {
      void session.index();
      const first = session.note.pages()[0];
      if (!first || (!session.changed && await loadCover(item.id))) return;
      const behind = first.pdf ? await pdfNow.current?.small(first.pdf, COVER_WIDTH) : undefined;
      if (first.pdf && !behind) return;
      session.changed = false;
      const doc = await session.page(first.id);
      await saveCovers(item.id, first, doc, await picturesOn(doc, storage), behind);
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

  // Pictures that had not arrived may be here now.
  useEffect(() => {
    if (!layer || !view) return;
    layer.retry();
    near.forEach((id) => view.pageReady(id));
  }, [layer, missing]);

  // ------------------------------------------------------------------ text

  const addText = (page: Page, x: number, y: number, content: JSONContent | null = null) => {
    void session.page(page.id).then((doc) => {
      const at = Math.min(x, page.w - 80);
      const width = Math.min(420, page.w - at - 24);
      history.step(() => fresh.current.set(doc.addBox(at, onLines(page, y), Math.max(80, width)), content));
      relaid();
    });
  };

  /** Where the cursor is, or in a new text box in the middle of the screen. */
  const put = (content: JSONContent) => {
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

  const addLink = ({ label, href }: PageLink) => put([
    { type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] },
    { type: 'text', text: ' ' },
  ] as unknown as JSONContent);

  const changeWebLink = (address: string | null, text: string) => {
    const editor = focused?.editor;
    if (editor?.isActive('link')) {
      const run = editor.chain().focus().extendMarkRange('link');
      if (address) run.setLink({ href: address }).run();
      else run.unsetLink().run();
    } else if (!address) return;
    else if (editor && !editor.state.selection.empty) editor.chain().focus().setLink({ href: address }).run();
    else addLink({ label: text, href: address });
  };

  const webLinkNow = () => {
    const editor = focused?.editor;
    const href = editor?.getAttributes('link').href as string | undefined;
    if (href) return { address: href.startsWith('#') ? '' : href.replace(/^mailto:/, '') };
    return { address: '', ...((!editor || editor.state.selection.empty) && { text: '' }) };
  };

  /** Dialogs take the cursor away, but what they add still belongs where it was. */
  const ask = (which: 'link' | 'web-link') => {
    paused.current = true;
    setDialog(which);
  };
  const answered = () => {
    paused.current = false;
    setDialog(null);
  };

  const addPictures = async (files: Iterable<File>) => {
    try {
      for (const file of files) {
        const at = view?.middle();
        const page = pagesNow.current.find((p) => p.id === at?.page);
        if (!at || !page) return;
        const { blob, w, h } = await preparePicture(file);
        const id = await storage.addFile(blob);
        library.addPictureFile(item.id, id);
        const doc = await session.page(page.id);
        const k = Math.min(1, 480 / w, page.w * 0.7 / w, page.h * 0.6 / h);
        const size = { w: w * k, h: h * k };
        const x = Math.min(page.w - size.w, Math.max(0, at.x - size.w / 2));
        const y = Math.min(page.h - size.h, Math.max(0, at.y - size.h / 2));
        setTool('lasso');
        history.step(() => setPicked({ page: page.id, id: doc.addPicture({ ...size, x, y, file: id }) }));
      }
    } catch (error) {
      console.error(error);
      setNotice(say(error));
    }
  };

  const deletePicked = () => {
    if (!picked) return;
    setPicked(null);
    history.step(() => session.pages.get(picked.page)?.removePicture(picked.id));
  };

  const addTemplate = async ({ paper, boxes }: Template) => {
    const { w, h } = page && !page.pdf && !isCanvas(page) ? page : PAGE_SIZES.a4;
    const id = crypto.randomUUID();
    const doc = await session.page(id);
    const line = gapOf(paper);
    goingTo.current = id;
    history.step(() => {
      session.note.insert([{ w, h, paper }], page?.id, [id]);
      for (const box of boxes) {
        const y = onLines({ id, order: 0, w, h, paper }, (box.row < 0 ? h / line + box.row : box.row) * line);
        const added = doc.addBox(box.x * w, y, box.w * w);
        const { body } = doc.boxes().find((b) => b.id === added)!;
        doc.doc.transact(() => prosemirrorJSONToYXmlFragment(textSchema, { type: 'doc', content: box.content }, body), USER);
      }
    });
  };

  /** The tool to return to once space has been made. */
  const before = useRef<Tool>('pen');
  const insert: Inserts = {
    text: (text) => put({ type: 'text', text }),
    table: (rows, columns) => (focused ? insertTable(focused.editor, rows, columns) : put(tableOf(rows, columns))),
    picture: () => picker.current!.click(),
    webLink: () => ask('web-link'),
    pageLink: () => ask('link'),
    template: () => setDialog('template'),
    space: () => {
      if (tool !== 'space') before.current = tool;
      setTool('space');
      setNotice('Drag down to push everything below it down, or up to close a gap.');
    },
  };
  const insertNow = useRef(insert);
  insertNow.current = insert;
  const handlers = useRef({ addPictures, deletePicked, picked, full });
  handlers.current = { addPictures, deletePicked, picked, full };

  // Pictures and words copied elsewhere can be pasted right onto the page.
  useEffect(() => {
    if (!view) return;
    const paste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest?.('input, textarea, dialog')) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const files = [...e.clipboardData?.files ?? []].filter((f) => f.type.startsWith('image/'));
      const inText = target.closest?.('[contenteditable="true"]');
      // Word and Excel add a picture of what was copied, but the words are what is wanted.
      if (inText && (text || !files.length)) return;
      e.preventDefault();
      e.stopPropagation();
      if (files.length) return void handlers.current.addPictures(files);
      if (view.canPaste) {
        setTool('lasso');
        view.paste();
      } else if (text.trim()) {
        const lines = text.replace(/\r/g, '').trim().split('\n');
        putNow.current(lines.map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) as unknown as JSONContent);
      }
    };
    document.addEventListener('paste', paste, true);
    return () => document.removeEventListener('paste', paste, true);
  }, [view]);
  const putNow = useRef(put);
  putNow.current = put;

  /** Follow a link, so that Back returns to this very page. */
  const currentNow = useRef('');
  currentNow.current = current;
  useEffect(() => {
    const follow = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest('a[href]');
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute('href')!;
      if (!href.startsWith('#/note/')) {
        // While typing, a click puts the cursor there. Holding Ctrl opens the link all the same.
        if (toolNow.current !== 'text' || e.ctrlKey || e.metaKey) openOutside(href).catch((error) => setNotice(say(error)));
        return;
      }
      window.history.replaceState(null, '', pathTo({ at: 'note', id: item.id, page: currentNow.current }));
      location.hash = href;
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
      if (k === 'f11') return act(() => setFull((now) => !now));
      if (e.altKey && e.shiftKey && 'dtf'.includes(k)) {
        return act(() => insertNow.current.text(k === 'd' ? dateNow() : k === 't' ? timeNow() : `${dateNow()}, ${timeNow()}`));
      }
      if (e.ctrlKey || e.metaKey) {
        if (k === 'k') return act(() => insertNow.current.webLink());
        if (k === 'z') return act(() => (e.shiftKey ? history.redo() : history.undo()));
        if (k === 'y') return act(() => history.redo());
        if (k === '=' || k === '+') return act(() => view.zoomBy(1.25));
        if (k === '-') return act(() => view.zoomBy(0.8));
        if (k === '0') return act(() => view.fit());
        if (k === 'f') return act(() => { setTags(false); setFind((now) => now ?? ''); });
        if (inText(e)) return;
        if (k === 'c') return act(() => view.copySelection());
        if (k === 'x') return act(() => { view.copySelection(); view.deleteSelection(); });
        if (k === 'd') return act(() => view.duplicateSelection());
        return;
      }
      if (k === 'escape') {
        if (inText(e)) return act(() => (e.target as HTMLElement).blur());
        if (handlers.current.full) setFull(false);
        setPicked(null);
        return view.clearSelection();
      }
      if (inText(e) || e.altKey) return;
      const tools: Record<string, Tool> = { p: 'pen', e: 'eraser', l: 'lasso', t: 'text', s: 'shape', h: 'hand' };
      if (tools[k]) return act(() => setTool(tools[k]!));
      if (k === 'delete' || k === 'backspace') return act(() => (handlers.current.picked ? handlers.current.deletePicked() : view.deleteSelection()));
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
    setNotice('Link copied. Add it to any note with Insert, “Link to a page”.');
  };

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const openFind = (open: boolean) => {
    setTags(false);
    setFind(open ? '' : null);
  };

  const pickedPage = picked && pages.find((p) => p.id === picked.page);
  const pickedPicture = picked && session.pages.get(picked.page)?.pictures().find((p) => p.id === picked.id);
  const place = last && view?.place(last.id);
  const sizeNow = page && (Object.keys(PAGE_SIZES) as PageSize[]).find((s) => PAGE_SIZES[s].w === page.w && PAGE_SIZES[s].h === page.h);

  return (
    <div className={`editor tool-${tool} ${settings.showPages ? 'with-pages' : ''} ${find !== null || tags ? 'with-find' : ''} ${full ? 'full' : ''} dock-${settings.dock}`}>
      <header className="top-bar">
        <div className="title">
          <button className="icon" aria-label="Back to the notebook" title="Back to the notebook" onClick={() => go({ at: 'folder', id: item.parent! })}><ChevronLeft /></button>
          <div className="title-words">
            <input aria-label="Name" key={item.name} defaultValue={item.name} maxLength={200}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (!name) e.target.value = item.name;
                else if (name !== item.name) library.update(item.id, { name });
              }} />
            <span className="note">{placeOf(library, item)}</span>
            <button className="page-now" aria-label={`Page ${number} of ${pages.length}. Go to a page`} onClick={() => setDialog('go')}>{number} / {pages.length}</button>
          </div>
        </div>
        <ToolTray tool={tool} held={held} onTool={setTool} />
        <div className="right">
          <SyncButton library={library} />
          <InsertMenu insert={insert} />
          <button className="icon" aria-label="Undo" title="Undo" disabled={!history.canUndo} onClick={() => history.undo()}><Undo2 /></button>
          <button className="icon" aria-label="Redo" title="Redo" disabled={!history.canRedo} onClick={() => history.redo()}><Redo2 /></button>
          <button className="icon roomy" aria-label="Find" title="Find" aria-pressed={find !== null} onClick={() => openFind(find === null)}><Search /></button>
          <button className="icon roomy" aria-label="Pages" title="Pages" aria-pressed={settings.showPages} onClick={() => change({ showPages: !settings.showPages })}><Files /></button>
          <Menu label="More" face={<EllipsisVertical />}>
            {(close) => {
              const row = (Face: typeof Plus, name: string, act: () => void, off = false, press = '') => (
                <button className="row" disabled={off} onClick={() => { close(); act(); }}><Face />{name}{press && <span className="press">{press}</span>}</button>
              );
              return (
                <>
                  {row(FilePlus2, 'Add a page here', () => addPage(page), !!page && isCanvas(page))}
                  {row(SquareDashed, 'Paper…', () => setDialog('paper'), !page || !!page.pdf)}
                  <div className="tight">
                    {row(Search, 'Find', () => openFind(true))}
                    {row(Files, 'Pages', () => change({ showPages: !settings.showPages }))}
                  </div>
                  {row(Tags, 'Tags', () => { setFind(null); setTags(true); })}
                  {row(Maximize, 'Full page view', () => setFull(true), false, 'F11')}
                  {row(Copy, 'Copy link to this page', () => page && copyLink(page))}
                  {row(ClipboardPaste, 'Paste ink', () => { setTool('lasso'); view?.paste(); }, !view?.canPaste)}
                  {row(FileDown, 'Save as PDF…', () => setDialog('export'), absent)}
                  <label className="row"><Hand />Draw with a finger
                    <Switch label="Draw with a finger" on={settings.fingerDraws} onChange={(fingerDraws) => change({ fingerDraws })} />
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

      {tags && (
        <TagsPanel library={library} session={session} onClose={() => setTags(false)}
          onGo={(id, p) => (id === item.id ? view?.goTo(p) : go({ at: 'note', id, page: p }))} />
      )}

      <main ref={stage} className="stage" aria-label="Pages to write on" onPointerDown={() => setPicked(null)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void addPictures([...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')));
        }} />
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => {
        void addPictures([...e.target.files!]);
        e.target.value = '';
      }} />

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
          {pickedPage && pickedPicture && layer && (
            <PictureFrame view={view} layer={layer} page={pickedPage} picture={pickedPicture} onDelete={deletePicked}
              onChange={(at) => history.step(() => session.pages.get(pickedPage.id)!.setPicture(pickedPicture.id, at))} />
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
        <TextBar focused={focused} history={history} painter={painter} onPainter={setPainter} onDelete={() => {
          const { page: p, id } = focused;
          setFocused(null);
          history.step(() => session.pages.get(p)!.removeBox(id));
        }} />
      )}

      {full && <button className="icon leave-full" aria-label="Leave full page view" title="Leave full page view" onClick={() => setFull(false)}><Minimize /></button>}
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
      {dialog === 'link' && <LinkDialog library={library} onPick={addLink} onClose={answered} />}
      {dialog === 'web-link' && <WebLinkDialog start={webLinkNow()} onDone={changeWebLink} onClose={answered} />}
      {dialog === 'template' && <TemplateDialog onPick={(t) => void addTemplate(t).catch((error) => setNotice(say(error)))} onClose={() => setDialog(null)} />}
    </div>
  );
}
