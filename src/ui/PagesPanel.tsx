import { Ellipsis, X } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Page } from '../pages/note-doc.ts';
import type { Session } from '../pages/session.ts';
import type { Chapter, PdfPages } from '../pdf/pdf-pages.ts';
import { storage } from '../storage/index.ts';
import { Menu } from './kit.tsx';
import { picturesOn } from './pictures.ts';
import { useShade } from './theme.ts';
import { drawPage } from './thumbs.ts';

const WIDTH = 116;
type PageMenu = (page: Page, close: () => void) => ReactNode;

const Thumb = memo(function Thumb({ page, session, pdf }: { page: Page; session: Session; pdf: PdfPages | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = useShade();
  useEffect(() => {
    const c = canvas.current!;
    let shown = false;
    let timer: ReturnType<typeof setTimeout>;
    let picture: HTMLCanvasElement | undefined;
    let images: Map<string, CanvasImageSource> | undefined;
    let stop = () => {};
    const draw = async () => {
      const doc = session.pages.get(page.id);
      images = doc && await picturesOn(doc, storage);
      if (shown) drawPage(c, page, doc, WIDTH * 2, picture, images, dark && !page.pdf);
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void draw().catch(console.error), 700);
    };
    const watcher = new IntersectionObserver((entries) => {
      shown = entries.at(-1)!.isIntersecting;
      stop();
      if (!shown) {
        // Hundreds of finished thumbnails would take a lot of memory.
        c.width = c.height = 0;
        picture = undefined;
        return;
      }
      void session.page(page.id).then(async (doc) => {
        if (!shown) return;
        stop();
        doc.doc.on('update', later);
        stop = () => doc.doc.off('update', later);
        await draw();
        if (!page.pdf || !pdf) return;
        picture = await pdf.small(page.pdf, WIDTH * 2);
        await draw();
      }).catch(console.error);
    }, { rootMargin: '200px' });
    watcher.observe(c);
    return () => {
      shown = false;
      watcher.disconnect();
      clearTimeout(timer);
      stop();
    };
  }, [page.id, page.w, page.h, page.pdf, page.paper.style, page.paper.gap, page.paper.color, page.paper.lines, pdf, dark]);
  return <canvas ref={canvas} style={{ aspectRatio: `${page.w} / ${Math.min(page.h, page.w * 1.42)}` }} />;
});

const Row = memo(function Row({ page, number, current, session, pdf, menu, onGo }: {
  page: Page; number: number; current: boolean; session: Session; pdf: PdfPages | null; menu: PageMenu; onGo: (id: string) => void;
}) {
  return (
    <li aria-current={current ? 'page' : undefined}>
      <button className="thumb" aria-label={`Page ${number}`} onClick={() => onGo(page.id)}>
        <Thumb page={page} session={session} pdf={pdf} />
      </button>
      <span>{number}</span>
      <Menu label={`Page ${number} options`} face={<Ellipsis />} align="center">{(close) => menu(page, close)}</Menu>
    </li>
  );
});

export function PagesPanel({ session, pages, current, pdf, menu, onGo, onClose }: {
  session: Session; pages: Page[]; current: string; pdf: PdfPages | null;
  menu: PageMenu; onGo: (id: string) => void; onClose: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [contents, setContents] = useState(false);
  // The rows only need to be drawn again when their own page changes, even in a long PDF.
  const latest = useRef({ menu, onGo });
  latest.current = { menu, onGo };
  const rowMenu = useCallback<PageMenu>((page, close) => latest.current.menu(page, close), []);
  const rowGo = useCallback((id: string) => latest.current.onGo(id), []);

  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [current, contents]);
  useEffect(() => { void pdf?.chapters().then(setChapters).catch(console.warn); }, [pdf]);

  const open = async (chapter: Chapter) => {
    const no = await pdf!.pageOf(chapter).catch(() => undefined);
    const page = pages.find((p) => p.pdf === no);
    if (page) onGo(page.id);
  };

  return (
    <aside className="pages-panel" aria-label="Pages">
      <header>
        {chapters.length > 0 ? (
          <div className="tabs">
            <button aria-pressed={!contents} onClick={() => setContents(false)}>Pages</button>
            <button aria-pressed={contents} onClick={() => setContents(true)}>Contents</button>
          </div>
        ) : <h2>Pages</h2>}
        <button className="icon" aria-label="Close pages" onClick={onClose}><X /></button>
      </header>
      {contents ? (
        <ul className="chapters">
          {chapters.map((c, i) => (
            <li key={i}><button style={{ paddingLeft: 12 + c.depth * 14 }} onClick={() => void open(c)}>{c.title}</button></li>
          ))}
        </ul>
      ) : (
        <ol ref={list}>
          {pages.map((page, i) => (
            <Row key={page.id} page={page} number={i + 1} current={page.id === current} session={session} pdf={pdf} menu={rowMenu} onGo={rowGo} />
          ))}
        </ol>
      )}
    </aside>
  );
}
