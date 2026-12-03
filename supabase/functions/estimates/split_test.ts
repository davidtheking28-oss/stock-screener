import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { splitEntries } from './split.ts';

const H = 3_600_000, FRESH = 24 * H, KEEP = 7 * 24 * H, NOW = 1_000_000_000_000;
const e = (ageH: number) => ({ y0: 1, y1: 2, ts: NOW - ageH * H });

Deno.test('a fresh entry is served and not refreshed', () => {
  const r = splitEntries({ A: e(2) }, ['A'], NOW, FRESH, KEEP);
  assertEquals(r, { out: { A: { y0: 1, y1: 2 } }, stale: [], missing: [] });
});

Deno.test('a day-old entry is served at once and queued for a background refresh', () => {
  const r = splitEntries({ A: e(30) }, ['A'], NOW, FRESH, KEEP);
  assertEquals(r, { out: { A: { y0: 1, y1: 2 } }, stale: ['A'], missing: [] });
});

Deno.test('a never-seen or week-old symbol is the only kind a caller waits for', () => {
  const r = splitEntries({ B: e(24 * 8) }, ['A', 'B'], NOW, FRESH, KEEP);
  assertEquals(r, { out: {}, stale: [], missing: ['A', 'B'] });
});

Deno.test('a malformed entry counts as missing, never as fresh', () => {
  const r = splitEntries({ A: { y0: 1, y1: 2 } as never }, ['A'], NOW, FRESH, KEEP);
  assertEquals(r.missing, ['A']);
});
