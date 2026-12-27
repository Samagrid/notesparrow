import type { Size } from '../ink/geometry.ts';

export type PaperStyle = 'blank' | 'ruled' | 'grid' | 'dots' | 'cornell';
export type PaperColor = 'white' | 'cream' | 'yellow' | 'green' | 'blue' | 'lilac' | 'pink' | 'grey';
export type PaperGap = 'college' | 'narrow' | 'medium' | 'wide' | 'widest';
export type LineColor = 'grey' | 'blue' | 'green' | 'purple' | 'red';

export interface Paper {
  style: PaperStyle;
  color: PaperColor;
  gap: PaperGap;
  /** Without one, the lines suit the colour of the paper. */
  lines?: LineColor;
}

export const PAPER_STYLES: { id: PaperStyle; name: string }[] = [
  { id: 'ruled', name: 'Ruled' },
  { id: 'grid', name: 'Grid' },
  { id: 'dots', name: 'Dotted' },
  { id: 'cornell', name: 'Cornell' },
  { id: 'blank', name: 'Blank' },
];
export const PAPER_COLORS: Record<PaperColor, { name: string; fill: string; line: string }> = {
  white: { name: 'White', fill: '#ffffff', line: '#ccd7e6' },
  cream: { name: 'Cream', fill: '#fdf8e7', line: '#ddd3b4' },
  yellow: { name: 'Yellow', fill: '#fffbd9', line: '#ddd69c' },
  green: { name: 'Green', fill: '#eef7ee', line: '#bdd6bf' },
  blue: { name: 'Pale blue', fill: '#eef4fb', line: '#bccde2' },
  lilac: { name: 'Lilac', fill: '#f5f1fc', line: '#d0c5e6' },
  pink: { name: 'Pink', fill: '#fdf0f3', line: '#e6c5ce' },
  grey: { name: 'Grey', fill: '#f0f1f3', line: '#cbd0d8' },
};
export const LINE_COLORS: Record<LineColor, { name: string; line: string }> = {
  grey: { name: 'Grey', line: '#a3adbb' },
  blue: { name: 'Blue', line: '#93b4dd' },
  green: { name: 'Green', line: '#97c49f' },
  purple: { name: 'Purple', line: '#bba8dd' },
  red: { name: 'Red', line: '#e3a0a6' },
};
/** Distance between lines, in page units. 96 units are an inch. */
export const PAPER_GAPS: Record<PaperGap, { name: string; size: number }> = {
  college: { name: 'Very narrow', size: 20 },
  narrow: { name: 'Narrow', size: 24 },
  medium: { name: 'Medium', size: 32 },
  wide: { name: 'Wide', size: 42 },
  widest: { name: 'Very wide', size: 56 },
};

/** A newer version of the app may know papers that this one does not. */
export const gapOf = (paper: Paper) => (PAPER_GAPS[paper.gap] ?? PAPER_GAPS.medium).size;
export function paperColors(paper: Paper): { fill: string; line: string } {
  const { fill, line } = PAPER_COLORS[paper.color] ?? PAPER_COLORS.white;
  return { fill, line: (paper.lines && LINE_COLORS[paper.lines]?.line) ?? line };
}
export const PAGE_SIZES = {
  a4: { name: 'A4', w: 794, h: 1123 },
  a4wide: { name: 'A4 sideways', w: 1123, h: 794 },
  letter: { name: 'Letter', w: 816, h: 1056 },
  letterwide: { name: 'Letter sideways', w: 1056, h: 816 },
  canvas: { name: 'Endless canvas', w: 12000, h: 12000 },
} satisfies Record<string, Size & { name: string }>;
export type PageSize = keyof typeof PAGE_SIZES;

export const isCanvas = (page: Size) => page.w >= 6000;

/** The lines on a page, in page units, so the screen, thumbnails and PDF export all agree. */
export interface PaperLines {
  /** x0, y0, x1, y1 */
  lines: [number, number, number, number][];
  dots: [number, number][];
}

/** Only the part between y0 and y1 (and x0 and x1), as an endless page has very many lines. */
export function paperLines(paper: Paper, page: Size, area = { x0: 0, y0: 0, x1: page.w, y1: page.h }): PaperLines {
  const gap = gapOf(paper);
  const out: PaperLines = { lines: [], dots: [] };
  const x0 = Math.max(0, area.x0);
  const x1 = Math.min(page.w, area.x1);
  const y1 = Math.min(page.h, area.y1);
  const steps = (from: number, to: number, start = gap) => {
    const list: number[] = [];
    const first = start + Math.max(0, Math.ceil((from - start) / gap)) * gap;
    for (let n = first; n < to; n += gap) list.push(n);
    return list;
  };
  const { style } = paper;
  if (style === 'ruled') {
    for (const y of steps(area.y0, Math.min(y1, page.h - gap), gap * 3)) out.lines.push([x0, y, x1, y]);
  } else if (style === 'grid') {
    for (const y of steps(area.y0, y1)) out.lines.push([x0, y, x1, y]);
    for (const x of steps(x0, x1)) out.lines.push([x, Math.max(0, area.y0), x, y1]);
  } else if (style === 'dots') {
    for (const y of steps(area.y0, y1)) for (const x of steps(x0, x1)) out.dots.push([x, y]);
  } else if (style === 'cornell') {
    // A column for questions on the left, notes on the right and a summary at the bottom.
    const top = gap * 3;
    const bottom = page.h - gap * 6;
    const column = Math.round(page.w * 0.28);
    for (const y of steps(area.y0, Math.min(y1, bottom - 1), top)) {
      const from = y === top ? x0 : Math.max(x0, column);
      if (from < x1) out.lines.push([from, y, x1, y]);
    }
    out.lines.push([column, top, column, bottom], [0, bottom, page.w, bottom]);
  }
  return out;
}
