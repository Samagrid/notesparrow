import * as Y from 'yjs';
import { plainText } from './page-doc.ts';

/** One line of typed text, with enough about its looks to draw it small. */
export interface TextLine {
  text: string;
  /** 1 to 3 for a heading, 0 for the rest. */
  heading: number;
  /** How many lists it is inside. */
  depth: number;
  mark?: 'bullet' | 'todo' | 'done';
  /** The cells of a row in a table, in place of text. */
  cells?: string[];
}

/** Typed text as lines, from top to bottom. */
export function textLines(node: Y.XmlFragment | Y.XmlElement, depth = 0): TextLine[] {
  return node.toArray().flatMap((child): TextLine[] => {
    if (!(child instanceof Y.XmlElement)) return [];
    const name = child.nodeName;
    const plain = () => plainText(child).replace(/\n/g, ' ').trim();
    if (name === 'heading') return [{ text: plain(), heading: Number(child.getAttribute('level')) || 1, depth }];
    if (name === 'tableRow') {
      const cells = child.toArray().map((c) => (c instanceof Y.XmlElement ? plainText(c).replace(/\n/g, ' ').trim() : ''));
      return [{ text: '', heading: 0, depth, cells }];
    }
    if (name === 'listItem' || name === 'taskItem') {
      const [first, ...rest] = textLines(child, depth + 1);
      const done = String(child.getAttribute('checked' as never)) === 'true';
      const mark = name === 'listItem' ? 'bullet' as const : done ? 'done' as const : 'todo' as const;
      return [{ ...(first ?? { text: '', heading: 0, depth: depth + 1 }), mark }, ...rest];
    }
    // Lists, tables and quotes only hold other blocks.
    if (child.toArray().some((c) => c instanceof Y.XmlElement)) return textLines(child, depth);
    return [{ text: plain(), heading: 0, depth }];
  });
}
