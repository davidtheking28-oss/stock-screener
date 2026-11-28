// TradingView sends computed columns at full double precision (SMA50
// 343.47589999999997), which is ~29% of a 2MB universe response and compresses
// poorly. Eight significant digits is far below the feed's own precision: on a
// full live universe no value moved by more than 1e-7 relative.
const round = (v: unknown) => typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(8) : v;

// deno-lint-ignore no-explicit-any
export function compactScan(payload: any): any {
  if (!payload || !Array.isArray(payload.data)) return payload;
  return {
    ...payload,
    data: payload.data.map((r: { s: string; d: unknown[] }) => ({ ...r, d: Array.isArray(r.d) ? r.d.map(round) : r.d })),
  };
}
