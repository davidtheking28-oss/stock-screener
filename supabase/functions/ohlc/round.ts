// Yahoo's float32 prices arrive as 114.41000366210938. Four decimals is far below
// a cent's precision and cuts a 60-symbol batch roughly in half on the wire.
// Applied to the response only, never to what market_cache stores.
const r4 = (v: unknown) => typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(4) : v;

export function roundBars<T extends object>(bars: T[]): T[] {
  return bars.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, k === 't' ? v : r4(v)])) as T);
}
