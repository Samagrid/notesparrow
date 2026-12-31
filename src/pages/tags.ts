import * as Y from 'yjs';
import type { PageDoc } from './page-doc.ts';
import { plainText } from './page-doc.ts';

/** Marks for a paragraph, so that it can be found again. Things to do are checklist lines. */
export const TAGS = [
  { id: 'important', name: 'Important' },
  { id: 'question', name: 'Question' },
  { id: 'later', name: 'Remember for later' },
  { id: 'definition', name: 'Definition' },
  { id: 'idea', name: 'Idea' },
  { id: 'phone', name: 'Phone number' },
] as const;
export type Tag = (typeof TAGS)[number]['id'];

export interface Tagged {
  tag: Tag | 'todo';
  text: string;
  /** For things to do. */
  done: boolean;
}

/** Everything tagged on a page, from top to bottom. */
export function taggedOn(page: PageDoc): Tagged[] {
  return page.boxes().sort((a, b) => a.y - b.y || a.x - b.x).flatMap((box) => tagged(box.body));
}

function tagged(node: Y.XmlFragment | Y.XmlElement): Tagged[] {
  return node.toArray().flatMap((child): Tagged[] => {
    if (!(child instanceof Y.XmlElement)) return [];
    const found: Tagged[] = [];
    const attribute = (name: string): unknown => child.getAttribute(name);
    if (child.nodeName === 'taskItem') {
      // Lines nested under this one are things to do of their own.
      const own = child.toArray().find((c) => c instanceof Y.XmlElement);
      const text = own ? plainText(own).trim() : '';
      if (text) found.push({ tag: 'todo', text, done: String(attribute('checked')) === 'true' });
    }
    const tag = TAGS.find((t) => t.id === attribute('tag'))?.id;
    const text = tag && plainText(child).trim();
    if (tag && text) found.push({ tag, text, done: false });
    return [...found, ...tagged(child)];
  });
}
