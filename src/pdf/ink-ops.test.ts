import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newStroke, redraw } from '../ink/stroke.ts';
import { invert, strokeOps } from './ink-ops.ts';

test('a matrix turned around undoes the first one', () => {
  const m = [0, 4 / 3, 4 / 3, 0, -20, 35];
  const back = invert(m);
  const [x, y] = [120, 340];
  const [px, py] = [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
  assert.ok(Math.abs(back[0]! * px + back[2]! * py + back[4]! - x) < 1e-9);
  assert.ok(Math.abs(back[1]! * px + back[3]! * py + back[5]! - y) < 1e-9);
});

test('an even stroke is one line, and pressure starts a new one where the width changes', () => {
  const points = [0, 1, 2, 3].map((i) => ({ x: i * 10, y: 5, p: i / 3 }));
  const lines = (kind: 'ballpoint' | 'fountain') => strokeOps(redraw(newStroke({ kind, color: '#ff0000', width: 4 }), points), 'D').match(/\bS\b/g)!.length;
  assert.equal(lines('ballpoint'), 1);
  assert.equal(lines('fountain'), 3);
});

test('a dot has a line of no length, which round ends make visible', () => {
  const ops = strokeOps(redraw(newStroke({ kind: 'highlighter', color: '#ffe169', width: 20 }), [{ x: 7, y: 8, p: 0.5 }]), 'Dark');
  assert.match(ops, /\/Dark gs/);
  assert.match(ops, /7 8 m\n7 8 l\nS/);
});
