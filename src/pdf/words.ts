import type { Box } from '../ink/geometry.ts';
import { fold } from '../storage/storage.ts';

/** A run of words as the PDF library reports it. Its position is a matrix in PDF units. */
export interface Run {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}

export interface PageWords {
  text: string;
  /** Where each run starts in the text. */
  runs: { at: number; run: Run }[];
}

export function joinRuns(items: unknown[]): PageWords {
  let text = '';
  const runs: PageWords['runs'] = [];
  for (const item of items as Run[]) {
    if (typeof item.str !== 'string') continue; // a marker, not words
    if (item.str) runs.push({ at: text.length, run: item });
    text += item.str + (item.hasEOL ? '\n' : '');
  }
  return { text, runs };
}

/** Every place where one of the words appears, as start and end positions. */
export function places(text: string, words: string[]): [number, number][] {
  // Fold letter by letter, remembering where each came from, as folding can change the length.
  let folded = '';
  const from: number[] = [];
  let at = 0;
  for (const letter of text) {
    const f = fold(letter);
    for (let i = 0; i < f.length; i++) from.push(at);
    folded += f;
    at += letter.length;
  }
  from.push(at);
  const found: [number, number][] = [];
  for (const word of words) {
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length)) {
      found.push([from[i]!, Math.max(from[i]! + 1, from[i + word.length]!)]);
    }
  }
  return found.sort((a, b) => a[0] - b[0]);
}

/** Boxes around the words, in page units. `toPage` is the page's matrix from PDF units. */
export function boxesOf({ text, runs }: PageWords, words: string[], toPage: number[]): Box[] {
  const [ma, mb, mc, md, me, mf] = toPage as [number, number, number, number, number, number];
  const boxes: Box[] = [];
  let r = 0;
  for (const [start, end] of places(text, words)) {
    while (r > 0 && runs[r]!.at > start) r--;
    while (runs[r] && runs[r]!.at + runs[r]!.run.str.length <= start) r++;
    for (let i = r; runs[i] && runs[i]!.at < end; i++) {
      const { at, run } = runs[i]!;
      const [a, b, , , x, y] = run.transform as [number, number, number, number, number, number];
      const long = Math.hypot(a, b) || 1;
      const [ux, uy] = [a / long, b / long];
      const letters = run.str.length;
      const f0 = (Math.max(start, at) - at) / letters * run.width;
      const f1 = (Math.min(end, at + letters) - at) / letters * run.width;
      const tall = run.height || long;
      const corners = [[f0, -0.22], [f1, -0.22], [f0, 0.88], [f1, 0.88]].map(([along, up]) => {
        const px = x + ux * along! - uy * tall * up!;
        const py = y + uy * along! + ux * tall * up!;
        return [ma * px + mc * py + me, mb * px + md * py + mf];
      });
      const xs = corners.map((c) => c[0]!);
      const ys = corners.map((c) => c[1]!);
      boxes.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    }
  }
  return boxes;
}
