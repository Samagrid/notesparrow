import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Box } from '../ink/geometry.ts';
import type { PageView } from '../ink/page-view.ts';
import type { Page } from '../pages/note-doc.ts';
import type { Session } from '../pages/session.ts';
import type { PdfPages } from '../pdf/pdf-pages.ts';
import { places } from '../pdf/words.ts';
import { snippet, type Snippet } from '../search/search.ts';
import { storage } from '../storage/index.ts';
import { fold, searchWords } from '../storage/storage.ts';
import { say } from './kit.tsx';

interface Found extends Snippet { page: Page; number: number; pdf: boolean }

/** Finds words in the open note or PDF, and points them out on the pages. */
export function FindPanel({ session, pages, view, pdf, near, start, onClose }: {
  session: Session; pages: Page[]; view: PageView; pdf: PdfPages | null; near: string[]; start: string; onClose: () => void;
}) {
  const [query, setQuery] = useState(start);
  const [found, setFound] = useState<Found[] | null>(null);
  const [at, setAt] = useState('');
  const [problem, setProblem] = useState('');
  const words = useMemo(() => searchWords(query), [query]);
  useEffect(() => setQuery(start), [start]);

  useEffect(() => {
    setFound(null);
    if (!words.length) return;
    let old = false;
    const timer = setTimeout(async () => {
      try {
        await session.index();
        const rows = await storage.getText(session.item);
        const hits = rows.flatMap((row): Found[] => {
          const number = pages.findIndex((p) => p.id === row.page) + 1;
          const text = fold(row.text);
          if (!number || !words.every((w) => text.includes(w))) return [];
          return [{ page: pages[number - 1]!, number, pdf: row.source === 'pdf', ...snippet(row.text, words[0]!) }];
        });
        if (!old) setFound(hits.sort((a, b) => a.number - b.number));
      } catch (error) {
        if (!old) setProblem(say(error));
      }
    }, 150);
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [words, pages]);

  // Mark the words on the PDF pages near the screen.
  useEffect(() => {
    let old = false;
    const shown = pages.filter((p) => p.pdf && near.includes(p.id));
    if (!pdf || !words.length) view.setMarks(new Map());
    else {
      void Promise.all(shown.map(async (p): Promise<[string, Box[]]> => [p.id, await pdf.find(p.pdf!, words)]))
        .then((marks) => { if (!old) view.setMarks(new Map(marks)); }).catch(console.error);
    }
    return () => { old = true; };
  }, [words, near, pdf, pages]);

  // Mark typed words with the browser's own highlighting, which leaves the text itself alone.
  useEffect(() => {
    if (!('highlights' in CSS)) return;
    const mark = () => {
      const ranges: Range[] = [];
      const texts = document.createTreeWalker(view.overlay, NodeFilter.SHOW_TEXT, (n) => (
        n.parentElement?.closest('.text-body') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
      while (texts.nextNode()) {
        for (const [from, to] of places(texts.currentNode.textContent!, words)) {
          const range = new Range();
          range.setStart(texts.currentNode, from);
          range.setEnd(texts.currentNode, to);
          ranges.push(range);
        }
      }
      CSS.highlights.set('found', new Highlight(...ranges));
    };
    mark();
    const timer = setTimeout(mark, 300); // text boxes on new pages take a moment to appear
    return () => clearTimeout(timer);
  });

  useEffect(() => () => {
    view.setMarks(new Map());
    if ('highlights' in CSS) CSS.highlights.delete('found');
  }, []);

  const show = async (f: Found) => {
    setAt(f.page.id + f.pdf);
    const [box] = f.pdf && pdf ? await pdf.find(f.page.pdf!, words).catch(() => []) : [];
    if (box) view.goTo(f.page.id, { x: (box.x0 + box.x1) / 2, y: box.y0 });
    else view.goTo(f.page.id);
  };

  return (
    <aside className="find-panel" aria-label="Find" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <header>
        <label className="search"><Search />
          <input autoFocus type="search" placeholder={`Find in this ${pdf ? 'PDF' : 'note'}`} aria-label="Find" value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && found?.length) void show(found[(found.findIndex((f) => f.page.id + f.pdf === at) + 1) % found.length]!); }} />
        </label>
        <button className="icon" aria-label="Close find" title="Close find" onClick={onClose}><X /></button>
      </header>
      {problem && <p className="quiet" role="alert">{problem}</p>}
      <p className="quiet" role="status">
        {found && (found.length ? `On ${found.length} ${found.length === 1 ? 'page' : 'pages'}` : 'Not found. Handwriting cannot be searched yet.')}
      </p>
      {found && (
        <ol>
          {found.slice(0, 200).map((f) => (
            <li key={f.page.id + f.pdf}>
              <button aria-current={f.page.id + f.pdf === at || undefined} onClick={() => void show(f)}>
                <span className="number">{f.number}</span>
                <span className="snippet">{f.before}<mark>{f.match}</mark>{f.after}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
