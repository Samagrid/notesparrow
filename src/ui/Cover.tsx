import { useEffect, useState } from 'react';
import { NOTEBOOK_COLORS, type Item, type Library } from '../library/library.ts';
import { useShade } from './theme.ts';
import { darkCover, loadCover, onCover } from './thumbs.ts';

/** The colour of the notebook that an item is in. */
export const colorOf = (library: Library, item: Item): string => {
  const notebook = library.path(item.id)[0] ?? item;
  return (NOTEBOOK_COLORS[notebook.color ?? 'slate'] ?? NOTEBOOK_COLORS.slate).fill;
};

/** “Biology, Lectures” */
export const placeOf = (library: Library, item: Item): string => library.path(item.id).map((f) => f.name).join(', ');

/** The picture of a note's first page. */
export function Cover({ item, badge }: { item: Item; badge?: boolean }) {
  const [url, setUrl] = useState('');
  const dark = useShade() && item.type === 'note';
  useEffect(() => {
    let last = '';
    let gone = false;
    const show = async () => {
      const blob = (dark && await loadCover(darkCover(item.id))) || await loadCover(item.id);
      if (gone || !blob) return;
      URL.revokeObjectURL(last);
      setUrl(last = URL.createObjectURL(blob));
    };
    const load = () => void show().catch(console.warn);
    load();
    const stop = onCover(item.id, load);
    return () => {
      gone = true;
      stop();
      URL.revokeObjectURL(last);
    };
  }, [item.id, dark]);
  return (
    <span className={`cover ${dark ? 'dark' : ''}`}>
      {url ? <img src={url} alt="" /> : <span className="plain" />}
      {badge && item.type === 'pdf' && <span className="badge">PDF</span>}
    </span>
  );
}
