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
