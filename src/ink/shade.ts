import { paperColors, type Paper } from '../pages/paper.ts';

/**
 * How pages look in dark mode. Notes always keep the colours they were written in: this only
 * changes what is drawn on the screen.
 */
export const shade = {
  /** Pages without a PDF are shown dark. */
  dark: false,
  desk: '#e7e4ee',
  edge: '#d3cfe0',
  mark: '#ffd98a',
};

type Hsl = [h: number, s: number, l: number];

function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const l = (most + least) / 2;
  const range = most - least;
  if (!range) return [0, 0, l];
  const h = most === r ? ((g - b) / range + 6) % 6 : most === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return [h * 60, range / (1 - Math.abs(2 * l - 1)), l];
}

function toHex([h, s, l]: Hsl): string {
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** Remembers answers, as the same few colours are asked for with every stroke. */
function remember(work: (hex: string) => string): (hex: string) => string {
  const known = new Map<string, string>();
  return (hex) => {
    let found = known.get(hex);
    if (!found) {
      found = /^#[0-9a-f]{6}$/i.test(hex) ? work(hex) : hex;
      if (known.size > 500) known.clear();
      known.set(hex, found);
    }
    return found;
  };
}

/** Ink and text that can be read on dark paper: the same hue, but light. */
export const inkOnDark = remember((hex) => {
  const [h, s, l] = toHsl(hex);
  return toHex([h, s, Math.max(l, 0.93 - 0.35 * l)]);
});

/** A highlighter or marker that light text can be read on. */
export const markerOnDark = remember((hex) => {
  const [h, s, l] = toHsl(hex);
  return toHex([h, s * 0.6, l * 0.33]);
});

/** The colours to draw paper in. White and grey paper become the app's own dark violet. */
export function paperShown(paper: Paper, dark: boolean): { fill: string; line: string } {
  const { fill, line } = paperColors(paper);
  if (!dark) return { fill, line };
  const [h, s, l] = toHsl(fill);
  const plain = l === 1 || s < 0.15;
  const [lh, ls] = toHsl(line);
  return {
    fill: plain ? (l === 1 ? '#221a3a' : '#262432') : toHex([h, 0.26, 0.15]),
    line: paper.lines ? toHex([lh, ls * 0.6, 0.38]) : plain ? '#3a3159' : toHex([h, 0.2, 0.27]),
  };
}
