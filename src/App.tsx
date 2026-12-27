import { useEffect, useState, useSyncExternalStore } from 'react';
import { Library } from './library/library.ts';
import { unsaved } from './pages/saved-doc.ts';
import { sync } from './sync/sync.ts';
import { storage } from './storage/index.ts';
import { missingCovers, redrawCovers } from './ui/covers.ts';
import { EditorView } from './ui/EditorView.tsx';
import { say } from './ui/kit.tsx';
import { LibraryView } from './ui/LibraryView.tsx';
import { replaceRoute, useRoute } from './ui/router.ts';
import { useSync } from './ui/sync-ui.tsx';

const watchUnsaved = (tell: () => void) => {
  unsaved.listeners.add(tell);
  return () => { unsaved.listeners.delete(tell); };
};

export function App() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let closed = false;
    opening ??= Library.open(storage).then((l) => {
      sync.onChanged = (changed) => void redrawCovers(l, storage, changed);
      void sync.start(l, storage).catch((error) => console.error('Sync could not start', error));
      setTimeout(() => void missingCovers(l).then((some) => redrawCovers(l, storage, some)), 3000);
      return l;
    });
    opening.then((l) => { if (!closed) setLibrary(l); }, (error) => {
      console.error(error);
      if (!closed) setProblem(say(error));
    });
    return () => { closed = true; };
  }, []);

  if (problem) {
    return (
      <main className="problem" role="alert">
        <h1>Your notes could not be opened</h1>
        <p>Nothing has been changed or deleted.</p>
        <p className="detail">{problem}</p>
        <button className="main" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  return library && <Open library={library} />;
}

/** React may run an effect twice, but the first run of the app must only happen once. */
let opening: Promise<Library> | null = null;

function Open({ library }: { library: Library }) {
  const route = useRoute();
  const items = useSyncExternalStore(library.subscribe, () => library.items);
  const failing = useSyncExternalStore(watchUnsaved, () => unsaved.docs.size > 0);
  const note = route.at === 'note' && !library.isTrashed(route.id) ? library.get(route.id) : undefined;
  const lost = (route.at === 'note' && !note) || (route.at === 'folder' && library.isTrashed(route.id));
  const wide = innerWidth > 760;
  const { missing } = useSync();

  // Make the words in PDFs findable, once the app has settled.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (library.items.some((i) => i.type === 'pdf')) void import('./pdf/import.ts').then((m) => m.readPdfs(library, storage));
    }, 1500);
    return () => clearTimeout(timer);
  }, [items, missing.size]);

  useEffect(() => {
    // Start in the first notebook when there is room to show it beside the list.
    const first = library.notebooks()[0];
    if (lost || (route.at === 'home' && wide && first)) {
      replaceRoute(first && wide ? { at: 'folder', id: first.id } : { at: 'home' });
    }
  }, [route, lost]);

  return (
    <>
      {note ? <EditorView key={note.id} library={library} item={note} route={route as never} />
        : <LibraryView library={library} items={items} route={route} />}
      {failing && (
        <p className="unsaved" role="alert">
          Your latest changes are not saved. Keep the app open while it tries again.
        </p>
      )}
    </>
  );
}
