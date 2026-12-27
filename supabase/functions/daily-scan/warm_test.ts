import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { readAllKeys, warmChunks } from './warm.ts';

Deno.test('warmChunks: only 1y bar keys, prefix stripped, duplicates dropped', () => {
  const keys = ['ohlc:1y:AAPL', 'ohlc:MSFT', 'ohlc:1y:BRK-B', 'scan:v6:stocks', 'ohlc:1y:AAPL', 'ohlc:1y:'];
  assertEquals(warmChunks(keys), [['AAPL', 'BRK-B']]);
});

Deno.test('warmChunks: split into batches the ohlc function accepts', () => {
  const keys = Array.from({ length: 320 }, (_, i) => 'ohlc:1y:S' + i);
  const chunks = warmChunks(keys);
  assertEquals(chunks.map(c => c.length), [150, 150, 20]);
});

Deno.test('readAllKeys: reads past the thousand rows one answer holds', async () => {
  const all = Array.from({ length: 2300 }, (_, i) => 'ohlc:1y:S' + i);
  assertEquals(await readAllKeys((offset) => Promise.resolve(all.slice(offset, offset + 1000))), all);
});
