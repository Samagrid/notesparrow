import * as Y from 'yjs';
import { decodeStroke, drawOrder, encodeStroke, type InkStroke } from '../ink/stroke.ts';
import type { Storage } from '../storage/storage.ts';
import { USER } from './history.ts';
import { SavedDoc } from './saved-doc.ts';

/** Strokes to add or replace, and the ids of strokes to take away. */
export interface InkChange {
  set: InkStroke[];
  remove: string[];
}

export interface TextBox {
  id: string;
  x: number;
  y: number;
  w: number;
  body: Y.XmlFragment;
}

/** A picture on a page, under the ink. */
export interface Picture {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where its file is kept: see Storage.addFile. */
  file: string;
}

/** What is on one page: its ink, its typed text and its pictures. */
export class PageDoc extends SavedDoc {
  readonly ink = this.doc.getMap<Uint8Array>('ink');
  readonly texts = this.doc.getMap<Y.Map<unknown>>('texts');
  readonly pics = this.doc.getMap<Y.Map<unknown>>('pics');

  static async open(id: string, storage: Storage): Promise<PageDoc> {
    const page = new PageDoc(id, storage);
    await page.load();
    return page;
  }

  strokes(): InkStroke[] {
    return [...this.ink].map(([id, bytes]) => decodeStroke(id, bytes)).sort(drawOrder);
  }

  change({ set, remove }: InkChange): void {
    this.doc.transact(() => {
      for (const id of remove) this.ink.delete(id);
      for (const s of set) this.ink.set(s.id, encodeStroke(s));
    }, USER);
  }

  boxes(): TextBox[] {
    return [...this.texts].map(([id, t]) => ({
      id,
      x: t.get('x') as number,
      y: t.get('y') as number,
      w: t.get('w') as number,
      body: t.get('body') as Y.XmlFragment,
    }));
  }

  addBox(x: number, y: number, w: number): string {
    const id = crypto.randomUUID();
    const values: [string, unknown][] = [['x', x], ['y', y], ['w', w], ['body', new Y.XmlFragment()]];
    this.doc.transact(() => this.texts.set(id, new Y.Map(values)), USER);
    return id;
  }

  setBox(id: string, change: Partial<Pick<TextBox, 'x' | 'y' | 'w'>>): void {
    const box = this.texts.get(id);
    if (box) this.doc.transact(() => Object.entries(change).forEach(([k, v]) => box.set(k, v)), USER);
  }

  removeBox(id: string): void {
    this.doc.transact(() => this.texts.delete(id), USER);
  }

  /** From the bottom one to the top one. */
  pictures(): Picture[] {
    return [...this.pics].map(([id, p]) => ({ id, ...p.toJSON() } as Picture & { at: number }))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  }

  addPicture(picture: Omit<Picture, 'id'>): string {
    const id = crypto.randomUUID();
    this.doc.transact(() => this.pics.set(id, new Y.Map<unknown>(Object.entries({ ...picture, at: Date.now() }))), USER);
    return id;
  }

  setPicture(id: string, change: Partial<Pick<Picture, 'x' | 'y' | 'w' | 'h'>>): void {
    const picture = this.pics.get(id);
    if (picture) this.doc.transact(() => Object.entries(change).forEach(([k, v]) => picture.set(k, v)), USER);
  }

  removePicture(id: string): void {
    this.doc.transact(() => this.pics.delete(id), USER);
  }

  /** Everything typed on the page, for search. */
  typed(): string {
    return this.boxes().sort((a, b) => a.y - b.y || a.x - b.x).map((b) => plainText(b.body)).join('\n').trim();
  }

  get empty(): boolean {
    return !this.ink.size && !this.texts.size && !this.pics.size;
  }
}

/** Text without its formatting, one line per paragraph. */
export function plainText(node: Y.XmlFragment | Y.XmlElement): string {
  return node.toArray().map((child) => {
    if (child instanceof Y.XmlText) return child.toDelta().map((d: { insert: unknown }) => (typeof d.insert === 'string' ? d.insert : ' ')).join('');
    if (child instanceof Y.XmlElement) return `${plainText(child)}\n`;
    return '';
  }).join('').replace(/\n+/g, '\n');
}
