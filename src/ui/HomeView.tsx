import { Ellipsis, PenLine, Plus } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { Item, Library } from '../library/library.ts';
import { NoteDoc } from '../pages/note-doc.ts';
import { storage } from '../storage/index.ts';
import { colorOf, Cover, placeOf } from './Cover.tsx';
import { Menu } from './kit.tsx';
import { openCover } from './motion.ts';
import { placeIn } from './places.ts';
import { pathTo } from './router.ts';
import { pdfState, useSync } from './sync-ui.tsx';
import { ago, capital } from './when.ts';

type Options = (item: Item) => (close: () => void) => ReactNode;

export function HomeView({ library, options, actions, onNotebook }: {
  library: Library; options: Options; actions: ReactNode; onNotebook: () => void;
}) {
  const syncing = useSync();
  const [last, ...others] = library.recent();
  const notebooks = library.notebooks();
  const lastBook = last && library.path(last.id)[0]?.id;
  return (
    <div className="home">
      <header className="content-head">
        <h1>{last ? 'Pick up where you left off' : 'Write your first note'}</h1>
        <div className="head-actions">{actions}</div>
      </header>
      {last && (
        <div className={`latest ${others.length ? '' : 'alone'}`}>
          <Continue library={library} item={last} />
          {others.length > 0 && (
            <section className="recent" aria-labelledby="recent">
              <h2 id="recent">Recent</h2>
              <ul>
                {others.slice(0, 3).map((i) => (
                  <li key={i.id}><a href={pathTo({ at: 'note', id: i.id })}>
                    <Cover item={i} />
                    <span className="hit"><span className="name">{i.name}</span>
                      <span className="note">{pdfState(i, syncing) || [i.type === 'pdf' && 'PDF', library.path(i.id)[0]?.name, ago(i.changed)].filter(Boolean).join(', ')}</span></span>
                  </a></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <section aria-labelledby="notebooks">
        <h2 id="notebooks">Notebooks</h2>
        <ul className="books">
          {notebooks.map((n) => {
            const count = library.count(n.id);
            return (
              <li key={n.id}>
                <a href={pathTo({ at: 'folder', id: n.id })} aria-label={n.name} onClick={(e) => { if (!e.ctrlKey && !e.metaKey) openCover(e.currentTarget.querySelector('.book')!); }}>
                  <Book name={n.name} color={colorOf(library, n)} />
                  {n.id === lastBook && <span className="ribbon" title="Your last note is in here" />}
                </a>
                <div className="under"><span className="note">{count} {count === 1 ? 'note' : 'notes'}</span>
                  <Menu label={`${n.name} options`} face={<Ellipsis />}>{options(n)}</Menu></div>
              </li>
            );
          })}
          <li><button className="book-new" onClick={onNotebook}><Plus />New notebook</button></li>
        </ul>
      </section>
    </div>
  );
}

const Book = ({ name, color }: { name: string; color: string }) => (
  <span className="book" style={{ '--c': color } as CSSProperties}><span className="book-name">{name}</span></span>
);

function Continue({ library, item }: { library: Library; item: Item }) {
  const [page, setPage] = useState('');
  useEffect(() => {
    let old = false;
    void NoteDoc.open(item.id, storage).then((note) => {
      const pages = note.pages();
      const at = Math.max(0, pages.findIndex((p) => p.id === placeIn(item.id)));
      if (!old && pages.length > 1) setPage(`Page ${at + 1} of ${pages.length}, `);
    }).catch(console.warn);
    return () => { old = true; };
  }, [item.id]);
  const edited = `edited ${ago(item.changed)}`;
  return (
    <a className="continue" href={pathTo({ at: 'note', id: item.id })}>
      <span className="continue-words">
        <span className="continue-name">{item.name}</span>
        <span className="note">{placeOf(library, item)}</span>
        <span className="note">{page ? page + edited : capital(edited)}</span>
        <span className="main button"><PenLine />Continue writing</span>
      </span>
      <Cover item={item} />
    </a>
  );
}
