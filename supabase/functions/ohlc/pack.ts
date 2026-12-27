import { roundBars } from "./round.ts";

// Same bars, about half the bytes: one array per field, dates and closes as
// steps from the previous bar, open/high/low as offsets from the close, prices in
// whole cents (1/10000 when a price needs it). Exactly what roundBars returns once
// decoded (_unpackBars in the client). null = something here is not a plain
// number, so the caller sends the ordinary bars instead.
type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Packed = { s: number; t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] };

export function packBars(input: unknown): Packed | null {
  if (!Array.isArray(input) || !input.length) return null;
  const bars = roundBars(input) as Bar[];
  if (!bars.every((b) => [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite))) return null;
  const s = bars.every((b) => [b.o, b.h, b.l, b.c].every((p) => Math.round(p * 100) / 100 === p)) ? 100 : 10000;
  const n = (p: number) => Math.round(p * s);
  return {
    s,
    t: bars.map((b, i) => i ? b.t - bars[i - 1].t : b.t),
    c: bars.map((b, i) => i ? n(b.c) - n(bars[i - 1].c) : n(b.c)),
    o: bars.map((b) => n(b.o) - n(b.c)),
    h: bars.map((b) => n(b.h) - n(b.c)),
    l: bars.map((b) => n(b.l) - n(b.c)),
    v: bars.map((b) => b.v),
  };
}

// The client says which stretch of days it already holds, as [first t, last t,
// barsMark of the stretch]. When this series has exactly the same prices and
// volumes there, only the days around it are returned. A split, a dividend
// adjustment or a revised day changes the mark, and null means "send it all".
// Same function as _barsMark in the client: change both together.
export function barsMark(bars: Bar[]): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const add = (x: number) => {
    a = Math.imul(a ^ x, 0x01000193); a ^= a >>> 15;
    b = Math.imul(b ^ x, 0x85ebca6b); b ^= b >>> 13;
  };
  for (const x of bars) {
    for (const n of [x.t, Math.round(x.o * 1e4), Math.round(x.h * 1e4), Math.round(x.l * 1e4), Math.round(x.c * 1e4), x.v]) {
      add(n | 0); add(Math.floor(n / 4294967296));
    }
  }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

export function packMissing(input: unknown, have: unknown): Packed | null {
  if (!Array.isArray(input) || !Array.isArray(have) || have.length !== 3) return null;
  const bars = roundBars(input) as Bar[];
  const from = bars.findIndex((b) => b.t === have[0]), to = bars.findIndex((b) => b.t === have[1]);
  if (from < 0 || to < from || barsMark(bars.slice(from, to + 1)) !== have[2]) return null;
  return packBars([...bars.slice(0, from), ...bars.slice(to + 1)]);
}

// What market_cache holds: the packed series as ONE json string. As an array of
// {t,o,h,l,c,v} objects a year took 31KB of text per symbol, and Postgres spent
// 210ms turning 60 of them into text for every batch (2026-12-27). Below a dollar
// four decimals are too coarse (SHIB-USD is 0.00001), so those stay as they came.
export function storeBars(bars: unknown): unknown {
  const p = packBars(bars);
  return p && (bars as Bar[]).every((b) => b.l >= 1) ? JSON.stringify(p) : bars;
}

export function loadBars(stored: unknown): unknown {
  if (typeof stored !== 'string') return stored;
  const p = JSON.parse(stored) as Packed;
  let t = 0, c = 0;
  return p.t.map((dt, i) => {
    t += dt; c += p.c[i];
    return { t, o: (c + p.o[i]) / p.s, h: (c + p.h[i]) / p.s, l: (c + p.l[i]) / p.s, c: c / p.s, v: p.v[i] };
  });
}
