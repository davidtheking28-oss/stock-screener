import type { Estimate } from "../_shared/estimates.ts";

export type Entry = Estimate & { ts: number };

// An analyst growth estimate moves over weeks, not hours, so an entry past the
// 24h freshness mark is still worth showing at once while it is refreshed behind
// the response. Only a symbol never seen, or older than keepMs, makes a caller wait.
export function splitEntries(cached: Record<string, Entry>, symbols: string[], now: number, freshMs: number, keepMs: number) {
  const out: Record<string, Estimate> = {};
  const stale: string[] = [];
  const missing: string[] = [];
  for (const s of symbols) {
    const e = cached[s];
    const age = e && typeof e.ts === 'number' ? now - e.ts : NaN;
    if (!(age < keepMs)) { missing.push(s); continue; }
    out[s] = { y0: e.y0, y1: e.y1 };
    if (age >= freshMs) stale.push(s);
  }
  return { out, stale, missing };
}
