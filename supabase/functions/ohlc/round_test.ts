import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { roundBars } from './round.ts';

Deno.test('float32 noise is trimmed, timestamps and volume are untouched', () => {
  const out = roundBars([{ t: 1764772200, o: 112.5, h: 114.88999938964844, l: 112.22000122070312, c: 114.41000366210938, v: 24478300 }]);
  assertEquals(out, [{ t: 1764772200, o: 112.5, h: 114.89, l: 112.22, c: 114.41, v: 24478300 }]);
});

Deno.test('a missing field stays missing and the input is not mutated', () => {
  const src = [{ t: 1, c: 1.23456789 }];
  const out = roundBars(src);
  assertEquals(out, [{ t: 1, c: 1.2346 }]);
  assertEquals(src[0].c, 1.23456789);
});
