import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serveCached } from "../_shared/market_cache.ts";
import { lastSessionEdgeMs, universePolicy } from "../_shared/market_hours.ts";

import { readScanRequest, trimMap } from "./request_policy.ts";
import { compactScan } from "./compact.ts";

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};


const mem = new Map<string, { data: unknown; time: number }>();
const MEM_TTL = 5 * 60 * 1000;   // 5 min in-instance, while the session runs
// A full-market scan is the heaviest fetch in this project, so this is also
// where a TTL-only cache hurt most — see _shared/market_cache.ts. The DB freshness
// window and the stale bound (served at once, refreshed behind the response) come
// from universePolicy in _shared/market_hours.ts.

const _rate = new Map<string, { count: number; resetAt: number }>();
// A scan now issues TWO queries (stocks, then ADRs — see fetchUniverse in the
// client), so the old ceiling of 12 allowed only 6 scans/minute.
const RATE_LIMIT = 24;

async function fetchLive(body: unknown): Promise<unknown> {
  const res = await fetch(
    'https://scanner.tradingview.com/america/scan?label-product=screener-stock',
    { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) },
  );
  if (!res.ok) throw new Error('TradingView ' + res.status);
  return compactScan(await res.json());
}

function ok(data: unknown, src: string) {
  return new Response(JSON.stringify(data), {
    headers: { ...CORS, 'Content-Type': 'application/json', 'X-Cache': src },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  if(req.method!=='POST') return new Response(JSON.stringify({error:'method not allowed'}),{status:405,headers:{...CORS,Allow:'POST, OPTIONS','Content-Type':'application/json'}});
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const rl = _rate.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (rl.resetAt < now) { rl.count = 0; rl.resetAt = now + 60_000; }
  rl.count++;
  _rate.set(ip, rl);
  for(const [key,value] of _rate) if(value.resetAt<now) _rate.delete(key);
  trimMap(_rate,4096);
  if (rl.count > RATE_LIMIT) {
    return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again in a minute.' }), {
      status: 429, headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '60' },
    });
  }

  let parsed: Awaited<ReturnType<typeof readScanRequest>>;
  try { parsed=await readScanRequest(req); }
  catch(e){return new Response(JSON.stringify({error:e instanceof RangeError?'request too large':'unsupported or invalid scan query'}),{status:e instanceof RangeError?413:400,headers:{...CORS,'Content-Type':'application/json'}});}
  const {key,body}=parsed;

  // 1. warm in-instance cache
  const m = mem.get(key);
  const edge = lastSessionEdgeMs(Date.now());
  const policy = universePolicy(Date.now());
  if (m && m.time >= edge && Date.now() - m.time < (policy.ttl === Infinity ? Infinity : MEM_TTL)) return ok(m.data, 'MEM');

  // 2. persistent DB cache — fresh, stale-but-usable (background refresh), or
  // a blocking live fetch past the stale bound. Outside the session both bounds
  // are unlimited (see universePolicy).
  try {
    const { data, src } = await serveCached(key, policy.ttl, policy.maxStale, () => fetchLive(body), undefined, edge);
    // A STALE row is a fallback (or a row being refreshed behind the response); stamping
    // it with the current time would have this instance serve it as fresh for MEM_TTL.
    if (src !== 'STALE') { mem.set(key, { data, time: Date.now() }); trimMap(mem,3); }
    return ok(data, src);
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502, headers: { ...CORS, 'Content-Type': 'application/json' } });
  }
});
