import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { dbGet, dbPut } from "../_shared/market_cache.ts";
import { type Estimate, fetchEstimates } from "../_shared/estimates.ts";
import { type Entry, splitEntries } from "./split.ts";

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const CACHE_KEY = 'est:v1';
const FRESH_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SYMBOLS = 250;

const _rate = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const rl = _rate.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (rl.resetAt < now) { rl.count = 0; rl.resetAt = now + 60_000; }
  rl.count++;
  while (_rate.size > 4096) _rate.delete(_rate.keys().next().value as string);
  _rate.set(ip, rl);
  if (rl.count > RATE_LIMIT) return json({ error: 'Rate limit exceeded' }, 429);

  let body: { symbols?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'invalid JSON' }, 400); }
  const symbols = [...new Set((Array.isArray(body.symbols) ? body.symbols : [])
    .filter((s): s is string => typeof s === 'string' && /^[A-Za-z0-9.\-]{1,12}$/.test(s))
    .map((s) => s.toUpperCase()))];
  if (!symbols.length) return json({ error: 'missing symbols' }, 400);
  if (symbols.length > MAX_SYMBOLS) return json({ error: `at most ${MAX_SYMBOLS} symbols` }, 400);

  const cached = (await dbGet<Record<string, Entry>>(CACHE_KEY))?.data ?? {};
  const { out, stale, missing } = splitEntries(cached, symbols, now, FRESH_MS, KEEP_MS);

  async function refresh(list: string[]): Promise<Record<string, Estimate>> {
    const fresh = await fetchEstimates(list);
    if (Object.keys(fresh).length) {
      // Re-read before writing: another request may have stored its own symbols
      // since the read above, and overwriting would drop them.
      const latest = (await dbGet<Record<string, Entry>>(CACHE_KEY))?.data ?? {};
      const merged: Record<string, Entry> = {};
      for (const [s, e] of Object.entries(latest)) if (now - e.ts < KEEP_MS) merged[s] = e;
      for (const [s, e] of Object.entries(fresh)) merged[s] = { ...e, ts: now };
      await dbPut(CACHE_KEY, merged);
    }
    return fresh;
  }

  const blocking = missing.length ? refresh(missing) : Promise.resolve({} as Record<string, Estimate>);
  // Runs after the blocking write lands: both read-modify-write the same cache row,
  // so overlapping them would let one drop the other's symbols.
  // Optional-chained on purpose: if the runtime lacks it, stale entries simply
  // stay stale until they age out, rather than every request throwing.
  if (stale.length) (globalThis as any).EdgeRuntime?.waitUntil?.(blocking.catch(() => {}).then(() => refresh(stale)).catch((e) => console.error('estimates background refresh failed:', e)));
  Object.assign(out, await blocking);
  return json(out);
});
