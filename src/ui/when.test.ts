import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, capital } from './when.ts';

const now = new Date(2026, 11, 30, 10, 0).getTime();
const at = (...parts: [number, number, number, number, number]) => ago(new Date(...parts).getTime(), now);

test('times are told the way people say them', () => {
  const words = (n: number, unit: 'minute' | 'hour' | 'day') => new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-n, unit);
  assert.equal(ago(now - 20_000, now), 'just now');
  assert.equal(ago(now + 5_000, now), 'just now', 'another device’s clock may be ahead');
  assert.equal(at(2026, 11, 30, 9, 55), words(5, 'minute'));
  assert.equal(at(2026, 11, 30, 7, 0), words(3, 'hour'));
  assert.equal(at(2026, 11, 29, 23, 50), words(1, 'day'), 'last night is yesterday, not hours ago');
  assert.equal(at(2026, 11, 27, 9, 0), new Date(2026, 11, 27).toLocaleDateString(undefined, { weekday: 'long' }));
  assert.equal(at(2026, 11, 14, 9, 0), new Date(2026, 11, 14).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }));
  assert.match(at(2025, 11, 14, 9, 0), /2025/);
  assert.equal(capital('just now'), 'Just now');
});
