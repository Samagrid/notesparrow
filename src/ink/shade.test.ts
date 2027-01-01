import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINE_COLORS, PAPER_COLORS, type LineColor, type PaperColor } from '../pages/paper.ts';
import { inkOnDark, markerOnDark, paperShown } from './shade.ts';

const INKS = ['#1b2a4a', '#000000', '#5b6675', '#2f4bd8', '#0b7772', '#2f7d4f', '#c2333b', '#d9731a', '#7a45b0', '#bc2d66', '#8a6a00', '#1f6fc4'];
const MARKERS = ['#ffe169', '#ffc98a', '#ffb3c1', '#c5f0a4', '#a8e6f0', '#d9c8ff'];

const bright = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [bright(a), bright(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

test('every ink can be read on every dark paper', () => {
  for (const color of Object.keys(PAPER_COLORS) as PaperColor[]) {
    const { fill } = paperShown({ style: 'ruled', gap: 'medium', color }, true);
    for (const ink of INKS) {
      const c = contrast(inkOnDark(ink), fill);
      assert.ok(c >= 4.5, `${ink} on ${color}: ${c.toFixed(1)}`);
    }
  }
});

test('ordinary text can be read on every dark marker', () => {
  for (const m of MARKERS) {
    const c = contrast(inkOnDark('#1b2a4a'), markerOnDark(m));
    assert.ok(c >= 4.5, `${m}: ${c.toFixed(1)}`);
  }
});

test('lines on dark paper show, but stay quieter than ink', () => {
  for (const lines of Object.keys(LINE_COLORS) as LineColor[]) {
    const { fill, line } = paperShown({ style: 'ruled', gap: 'medium', color: 'white', lines }, true);
    assert.ok(contrast(line, fill) > 1.25 && contrast(line, fill) < 4, lines);
  }
});

test('light paper and unknown colours are left alone', () => {
  assert.deepEqual(paperShown({ style: 'ruled', gap: 'medium', color: 'white' }, false), { fill: '#ffffff', line: '#ccd7e6' });
  assert.equal(inkOnDark('red'), 'red');
  assert.equal(inkOnDark('#ffffff'), '#ffffff');
});
