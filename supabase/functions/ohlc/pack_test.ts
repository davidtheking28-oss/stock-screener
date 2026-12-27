import { roundBars } from './round.ts';
import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { barsMark, loadBars, packBars, packMissing, storeBars } from './pack.ts';

// tests/improvements.js decodes this same literal: change both together.
Deno.test('cent prices are packed as steps from the previous close', () => {
  assertEquals(
    packBars([
      { t: 1764772200, o: 112.5, h: 114.88999938964844, l: 112.22000122070312, c: 114.41000366210938, v: 24478300 },
      { t: 1764858600, o: 114, h: 115.5, l: 113.01, c: 113.29, v: 100 },
    ]),
    { s: 100, t: [1764772200, 86400], c: [11441, -112], o: [-191, 71], h: [48, 221], l: [-219, -28], v: [24478300, 100] },
  );
});

Deno.test('a sub-cent price switches the whole series to four decimals', () => {
  assertEquals(packBars([{ t: 1, o: 1.2346, h: 1.24, l: 1.23, c: 1.2346, v: 5 }]),
    { s: 10000, t: [1], c: [12346], o: [0], h: [54], l: [-46], v: [5] });
});

Deno.test('a hole in the data is never packed', () => {
  assertEquals(packBars([{ t: 1, o: 1, h: 1, l: 1, c: null, v: 5 }]), null);
  assertEquals(packBars([{ t: 1, o: 1, h: 1, l: 1, c: 1 }]), null);
  assertEquals(packBars([]), null);
});

// tests/improvements.js checks _barsMark against this same literal.
Deno.test('the mark of a stretch of days matches the client', () => {
  assertEquals(barsMark([
    { t: 1764772200, o: 112.5, h: 114.89, l: 112.22, c: 114.41, v: 24478300 },
    { t: 1764858600, o: 114, h: 115.5, l: 113.01, c: 113.29, v: 5000000000 },
  ]), 'fjr10a.1r1pps4');
});

const year = (f = 1) => Array.from({ length: 10 }, (_, i) => ({ t: 100 + i, o: (10 + i) * f, h: (12 + i) * f, l: (9 + i) * f, c: (11 + i) * f, v: 1000 + i }));
const holds = (bars: ReturnType<typeof year>) => [bars[2].t, bars[6].t, barsMark(bars.slice(2, 7))];

Deno.test('only the days around a matching stretch are sent', () => {
  const bars = year();
  assertEquals(packMissing(bars, holds(bars)), packBars([...bars.slice(0, 2), ...bars.slice(7)]));
});

Deno.test('a split or one revised volume sends the whole series', () => {
  assertEquals(packMissing(year(0.5), holds(year())), null);
  const revised = year(); revised[4].v++;
  assertEquals(packMissing(revised, holds(year())), null);
});

Deno.test('an unknown or malformed stretch sends the whole series', () => {
  const bars = year(), [a, b, m] = holds(bars);
  for (const have of [null, undefined, 'x', [a, b], [1, b, m], [a, 999, m], [b, a, m]]) assertEquals(packMissing(bars, have), null);
});

Deno.test('stored bars come back as the same bars, in a fraction of the size', () => {
  let c = 50;
  const bars = Array.from({ length: 251 }, (_, i) => {
    const o = c; c = Math.fround(c * (1 + Math.sin(i * 7) / 40));
    return { t: 1764772200 + i * 86400, o, h: Math.fround(Math.max(o, c) * 1.01), l: Math.fround(Math.min(o, c) * 0.99), c, v: 1000000 + i * 977 };
  });
  const stored = storeBars(bars);
  assertEquals(typeof stored, 'string');
  assertEquals(loadBars(stored), roundBars(bars));
  assertEquals((stored as string).length < JSON.stringify(bars).length / 2, true);
});

Deno.test('rows written before the change, holes and sub-dollar prices are kept as they are', () => {
  for (const bars of [[{ t: 1, o: 2, h: 2, l: 2, c: null, v: 5 }], [{ t: 1, o: 0.000012, h: 0.000013, l: 0.000011, c: 0.000012, v: 5 }], []]) {
    assertEquals(storeBars(bars), bars);
    assertEquals(loadBars(bars), bars);
  }
});
