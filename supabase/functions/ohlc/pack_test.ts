import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { packBars } from './pack.ts';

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
