export const WARM_PREFIX = 'ohlc:1y:';
export const WARM_BATCH = 150;

// The database answers with at most 1000 rows whatever `limit` asks for, so with
// 1,557 series on file a third were never warmed (2026-12-27).
export async function readAllKeys(page: (offset: number) => Promise<string[]>, size = 1000): Promise<string[]> {
  const keys: string[] = [];
  for (;;) {
    const got = await page(keys.length);
    keys.push(...got);
    if (got.length < size) return keys;
  }
}

// The symbols whose year of bars was cached recently are the ones the screeners
// validate day after day. Without a refresh after the close, the first scan of the
// next day fetched every one of them from Yahoo in the foreground (2.5-5s per
// screener, measured 2026-11-28).
export function warmChunks(keys: string[], size = WARM_BATCH): string[][] {
  const syms = [...new Set(keys.filter(k => k.startsWith(WARM_PREFIX)).map(k => k.slice(WARM_PREFIX.length)).filter(Boolean))];
  const out: string[][] = [];
  for (let i = 0; i < syms.length; i += size) out.push(syms.slice(i, i + size));
  return out;
}
