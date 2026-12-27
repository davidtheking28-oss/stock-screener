import { roundBars } from "./round.ts";
import { loadBars, packBars, packMissing, storeBars } from "./pack.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serveCached, dbGet, dbGetMany, dbPut } from "../_shared/market_cache.ts";
import { lastSessionEdgeMs, oneYearBarsPolicy } from "../_shared/market_hours.ts";

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const mem = new Map<string, { bars: unknown; time: number }>();
const MEM_TTL = 15 * 60 * 1000;      // 15min in-instance
const DB_TTL = 45 * 60 * 1000;       // 45min persistent freshness (3mo bars)
// Past the TTL but under this bound, serve the last bars immediately and
// refresh behind the response instead of blocking the caller on Yahoo — see
// _shared/market_cache.ts.
const MAX_STALE = 3 * 60 * 60 * 1000;      // 3h (3mo bars)

const _rate = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 400;   // one screener scan validates ~150 survivors from a single IP

function mapSymbol(raw: string): string {
  const s = raw.includes(':') ? raw.split(':')[1] : raw;
  // TradingView writes class/preferred shares as BRK.B and USB/PP; Yahoo wants
  // BRK-B and USB-PP. Only the dot was translated, so every preferred share 404'd
  // and its chart fell back to whatever stale bars were already cached.
  return s.replace(/[./]/g, '-').toUpperCase().slice(0, 12);
}

async function fetchYahoo(sym: string, range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=${range}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
  if (!r.ok) throw new Error('Yahoo ' + r.status);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  if (!res) throw new Error('no data');
  const ts: number[] = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const bars = ts.map((t, i) => ({
    t, o: q.open?.[i], h: q.high?.[i], l: q.low?.[i], c: q.close?.[i], v: q.volume?.[i],
  }));
  // Yahoo intermittently ships the most recent trading day with open/high/low/volume
  // populated but close:null (the close hasn't "finalized" in their chart payload yet,
  // even well after market close) — our filter below would drop the whole day,
  // making every chart look one full trading day stale. meta.regularMarketPrice is
  // the last traded price, so patch it in when it falls within that bar's own
  // high/low range (sanity check against using a stale/mismatched meta value).
  const last = bars[bars.length - 1];
  const rmp = res.meta?.regularMarketPrice;
  const rmt = res.meta?.regularMarketTime;
  // Only trust rmp for this bar if it belongs to the same session — otherwise a
  // symbol that stopped trading days ago would get its last price stamped onto a
  // day it never traded.
  const sameDay = last != null && rmt != null &&
    new Date(rmt * 1000).toISOString().slice(0, 10) === new Date(last.t * 1000).toISOString().slice(0, 10);
  if (last && last.c == null && rmp != null && sameDay && last.l != null && last.h != null) {
    // Clamp: after-hours prints legitimately fall outside the regular-session range.
    last.c = Math.min(last.h, Math.max(last.l, rmp));
  }
  await fillGaps(sym, bars);
  return bars.filter((b) => b.o != null && b.c != null).map((b) => ({
    ...b,
    // Yahoo ships the occasional thin-name bar with high < open (an opening
    // auction print their high/low never absorbed). A candle whose body escapes
    // its own wick can't be drawn, so widen the range to contain open and close.
    h: Math.max(b.h ?? b.o, b.o, b.c),
    l: Math.min(b.l ?? b.o, b.o, b.c),
  }));
}

const dayOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

// Yahoo's daily series sporadically loses whole sessions — on 2026-07-24 roughly
// 80% of US tickers came back as an all-null row, leaving a visible hole in the
// middle of every chart. Their intraday series still has those sessions, so
// rebuild the missing daily bar by aggregating the hourly one. Never touches the
// newest bar (the meta patch above owns that) and never invents a session that
// has no intraday prints, so a genuinely untraded day stays absent.
async function fillGaps(sym: string, bars: { t: number; o?: number; h?: number; l?: number; c?: number; v?: number }[]) {
  const holes = bars.slice(0, -1).filter((b) => b.o == null || b.c == null);
  if (!holes.length) return;
  const from = Math.min(...holes.map((b) => b.t)) - 86400;
  const to = Math.max(...holes.map((b) => b.t)) + 2 * 86400;
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1h&period1=${from}&period2=${to}`,
      { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } },
    );
    if (!r.ok) return;
    const res = (await r.json())?.chart?.result?.[0];
    const ts: number[] = res?.timestamp || [];
    const q = res?.indicators?.quote?.[0] || {};
    const want = new Set(holes.map((b) => dayOf(b.t)));
    const agg = new Map<string, { o: number; h: number; l: number; c: number; v: number; n: number }>();
    ts.forEach((t, i) => {
      const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
      const d = dayOf(t);
      if (o == null || c == null || h == null || l == null || !want.has(d)) return;
      const a = agg.get(d);
      if (!a) agg.set(d, { o, h, l, c, v: q.volume?.[i] || 0, n: 1 });
      else { a.h = Math.max(a.h, h); a.l = Math.min(a.l, l); a.c = c; a.v += q.volume?.[i] || 0; a.n++; }
    });
    for (const b of holes) {
      const a = agg.get(dayOf(b.t));
      // A real session spans several hourly bars; a single one is Yahoo's
      // live-price stub, not a day's trading.
      if (!a || a.n < 2) continue;
      b.o = a.o; b.c = a.c; b.v = a.v;
      // The opening auction print lands in the first hourly bar's open but not
      // always in its high/low, which can leave high < open on thin names.
      b.h = Math.max(a.h, a.o, a.c);
      b.l = Math.min(a.l, a.o, a.c);
    }
  } catch { /* gap filling is best-effort — a hole beats a wrong bar */ }
}

function ok(sym: string, bars: unknown, src: string) {
  return new Response(JSON.stringify({ symbol: sym, bars }), {
    headers: { ...CORS, 'Content-Type': 'application/json', 'X-Cache': src },
  });
}

// Shared by the single-symbol GET path and the batch POST path below, so both
// go through the exact same in-instance + persistent caching and freshness
// policy — a batch call and a concurrent single-symbol call warm each other's
// cache for free.
type Prefetched = Map<string, { data: unknown; age: number }> | null;
const cacheKey = (sym: string, range: string) => range === '1y' ? '1y:' + sym : sym;
function memBars(ckey: string, range: string) {
  const edge = range === '1y' ? oneYearBarsPolicy(Date.now()).lastClose : lastSessionEdgeMs(Date.now());
  const m = mem.get(ckey);
  return m && Date.now() - m.time < MEM_TTL && m.time >= edge ? m : null;
}
async function getBarsFor(sym: string, range: string, pre: Prefetched = null): Promise<{ bars: unknown; src: string }> {
  const ckey = cacheKey(sym, range);
  const policy = oneYearBarsPolicy(Date.now());
  // The 3-month series feeds the cards' charts. Taken before the last session edge
  // it ends on yesterday (pre-open) or on a half-finished candle (mid-session).
  const edge = range === '1y' ? 0 : lastSessionEdgeMs(Date.now());
  const m = memBars(ckey, range);
  if (m) return { bars: m.bars, src: 'MEM' };
  const { data: bars, src } = await serveCached(
    'ohlc:' + ckey,
    range === '1y' ? policy.ttl : DB_TTL,
    range === '1y' ? policy.maxStale : MAX_STALE,
    () => fetchYahoo(sym, range),
    {
      get: async (k: string) => {
        const row = pre ? pre.get(k) ?? null : await dbGet<unknown>(k);
        return row && { data: loadBars(row.data), age: row.age };
      },
      put: (k: string, bars: unknown) => dbPut(k, storeBars(bars)),
    },
    edge,
  );
  if (src !== 'STALE') {
    mem.set(ckey, { bars, time: Date.now() });
    while (mem.size > 1500) mem.delete(mem.keys().next().value as string);
  }
  return { bars, src };
}

// A cold cleanbase scan validates ~500 symbols one HTTP request at a time —
// this lets the client send a chunk (e.g. 50-100) in one call instead, cutting
// the ~500 function-invocation overheads down to a handful. Symbols are
// resolved with bounded internal concurrency so one big chunk can't fan out
// into an unbounded burst of Yahoo requests; a per-symbol failure is reported
// inline rather than failing the whole chunk.
const BATCH_CONCURRENCY = 12;
const BATCH_MAX = 150;
async function handleBatch(req: Request): Promise<Response> {
  let body: { symbols?: unknown; range?: unknown; format?: unknown; have?: unknown };
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'invalid JSON' }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } }); }
  const symbols = Array.isArray(body.symbols) ? body.symbols.filter((s) => typeof s === 'string') : [];
  if (!symbols.length) return new Response(JSON.stringify({ error: 'missing symbols' }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (symbols.length > BATCH_MAX) return new Response(JSON.stringify({ error: `at most ${BATCH_MAX} symbols per batch` }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const range = body.range === '1y' ? '1y' : '3mo';
  const have = Array.isArray(body.have) && body.have.length === symbols.length ? body.have : [];
  const results: { symbol: string; bars?: unknown; p?: unknown; keep?: true; error?: string }[] = new Array(symbols.length);
  // One market_cache read for the whole batch. Reading it per symbol made a fully
  // cached 60-symbol batch take ~2.3s (2026-12-03); null falls back to per-key reads.
  // Series this instance already holds are not read again.
  const pre = await dbGetMany(symbols.map((s) => cacheKey(mapSymbol(s), range)).filter((k) => !memBars(k, range)).map((k) => 'ohlc:' + k));
  let idx = 0;
  async function worker() {
    while (idx < symbols.length) {
      const i = idx++;
      const sym = mapSymbol(symbols[i]);
      try {
        const { bars, src } = await getBarsFor(sym, range, pre);
        // Opt-in: daily-scan and older pages keep getting plain bars.
        const missing = body.format === 'packed' ? packMissing(bars, have[i]) : null;
        if (missing) { results[i] = { symbol: sym, p: missing, keep: true }; continue; }
        const p = body.format === 'packed' ? packBars(bars) : null;
        results[i] = p ? { symbol: sym, p } : { symbol: sym, bars: roundBars(bars as { t: number }[]) };
        void src;
      } catch (e) {
        results[i] = { symbol: sym, error: (e as Error).message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, symbols.length) }, worker));
  return new Response(JSON.stringify({ results }), { headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const rl = _rate.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (rl.resetAt < now) { rl.count = 0; rl.resetAt = now + 60_000; }

  if (req.method === 'POST') {
    // A batch counts as more than one request against the same per-IP budget
    // (one "unit" per 10 symbols) — the budget was sized for ~150 single-symbol
    // calls, and a 60-symbol batch does the same upstream work as 60 of those.
    let bodyForCount: { symbols?: unknown };
    try { bodyForCount = await req.clone().json(); } catch { bodyForCount = {}; }
    const n = Array.isArray(bodyForCount.symbols) ? bodyForCount.symbols.length : 1;
    rl.count += Math.max(1, Math.ceil(n / 10));
    _rate.set(ip, rl);
    if (rl.count > RATE_LIMIT) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429, headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }
    return handleBatch(req);
  }

  while (_rate.size > 4096) _rate.delete(_rate.keys().next().value as string);
  rl.count++;
  _rate.set(ip, rl);
  if (rl.count > RATE_LIMIT) {
    return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
      status: 429, headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '60' },
    });
  }

  const url = new URL(req.url);
  const raw = url.searchParams.get('symbol') || '';
  if (!raw) return new Response(JSON.stringify({ error: 'missing symbol' }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const sym = mapSymbol(raw);
  const range = url.searchParams.get('range') === '1y' ? '1y' : '3mo';

  try {
    const { bars, src } = await getBarsFor(sym, range);
    return ok(sym, bars, src);
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502, headers: { ...CORS, 'Content-Type': 'application/json' } });
  }
});
