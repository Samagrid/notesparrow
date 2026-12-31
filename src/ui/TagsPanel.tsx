import { ListChecks, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Library } from '../library/library.ts';
import { NoteDoc } from '../pages/note-doc.ts';
import { PageDoc } from '../pages/page-doc.ts';
import type { Session } from '../pages/session.ts';
import { taggedOn, TAGS, type Tagged } from '../pages/tags.ts';
import { storage } from '../storage/index.ts';
import { say } from './kit.tsx';

interface Line extends Tagged { item: string; name: string; page: string; number: number }

const GROUPS = [{ id: 'todo', name: 'To do' }, ...TAGS] as const;

/** Lines with a tag, in this note or in all of them. */
async function collect(library: Library, session: Session, all: boolean): Promise<Line[]> {
  await session.index();
  const lines: Line[] = [];
  const items = all ? library.items.filter((i) => i.type !== 'folder' && !library.isTrashed(i.id)) : [library.get(session.item)!];
  for (const item of items) {
    // Only pages with typed text can have tags, and those are known already.
    const typed = new Set((await storage.getText(item.id)).filter((r) => r.source === 'typed').map((r) => r.page));
    if (!typed.size) continue;
    const pages = item.id === session.item ? session.list : (await NoteDoc.open(item.id, storage)).pages();
    for (const [i, { id }] of pages.entries()) {
      if (!typed.has(id)) continue;
      const doc = session.pages.get(id) ?? await PageDoc.open(id, storage);
      for (const t of taggedOn(doc)) lines.push({ ...t, item: item.id, name: item.name, page: id, number: i + 1 });
    }
  }
  return lines;
}

export function TagsPanel({ library, session, onGo, onClose }: {
  library: Library; session: Session; onGo: (item: string, page: string) => void; onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => void collect(library, session, all).then(
      (found) => { if (!closed) setLines(found); },
      (error) => { console.error(error); if (!closed) setProblem(say(error)); },
    );
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 600);
    };
    look();
    const docs = [...session.pages.values()].map((p) => p.doc);
    docs.forEach((d) => d.on('update', later));
    return () => {
      closed = true;
      clearTimeout(timer);
      docs.forEach((d) => d.off('update', later));
    };
  }, [all, session, session.pages.size]);

  return (
    <aside className="find-panel" aria-label="Tags" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <header>
        <div className="tabs">
          <button aria-pressed={!all} onClick={() => setAll(false)}>This note</button>
          <button aria-pressed={all} onClick={() => setAll(true)}>All notes</button>
        </div>
        <button className="icon" aria-label="Close tags" title="Close tags" onClick={onClose}><X /></button>
      </header>
      {problem && <p className="quiet" role="alert">{problem}</p>}
      {lines && !lines.length && <p className="quiet">Nothing is tagged yet. While typing, tap the tag button to mark a line as important, as a question or as something to do.</p>}
      <div className="tag-groups">
        {GROUPS.map(({ id, name }) => {
          const group = (lines ?? []).filter((l) => l.tag === id).sort((a, b) => Number(a.done) - Number(b.done));
          if (!group.length) return null;
          return (
            <section key={id}>
              <h3>{id === 'todo' ? <ListChecks /> : <span className="tag-face" data-tag={id} />}{name}</h3>
              <ol>
                {group.map((l, i) => (
                  <li key={i}>
                    <button className={l.done ? 'done' : ''} onClick={() => onGo(l.item, l.page)}>
                      <span className="number">{l.number}</span>
                      <span className="snippet">{l.text}{all && <span className="note"> {l.name}</span>}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>
    </aside>
  );
}
