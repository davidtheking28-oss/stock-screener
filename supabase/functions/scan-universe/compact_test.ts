import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { compactScan } from './compact.ts';

Deno.test('compactScan: floating-point noise is cut to 8 significant digits', () => {
  const out = compactScan({ data: [{ s: 'X:A', d: ['A', 343.47589999999997, 29.45551704217217, 0.000123456789] }], totalCount: 1 });
  assertEquals(out.data[0].d, ['A', 343.4759, 29.455517, 0.00012345679]);
  assertEquals(out.totalCount, 1);
});

Deno.test('compactScan: integers, strings and nulls are untouched', () => {
  const out = compactScan({ data: [{ s: 'X:B', d: [1774694400, 'Technology', null, 52000000000] }] });
  assertEquals(out.data[0].d, [1774694400, 'Technology', null, 52000000000]);
});

Deno.test('compactScan: a payload without rows passes through', () => {
  assertEquals(compactScan({ error: 'x' }), { error: 'x' });
});
