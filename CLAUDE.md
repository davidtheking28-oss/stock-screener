# Project: SEPA Stock Screener

## What it is
Single-file Minervini SEPA / Trend Template stock screener, Hebrew RTL. Runs
standalone at `https://davidtheking28-oss.github.io/stock-screener/` **and**
embedded as an iframe inside the trading journal (`c:/Users/david/trading-journal/dashboard.html`,
`#screener-frame`) — the iframe always points at the live production URL, so a
local edit does nothing anywhere else until it's pushed.

**Repo:** `C:\Users\david\stock-screener\` (local) | `davidtheking28-oss/stock-screener` (GitHub)

**No auto-push hook here** — unlike the trading-journal repo, changes must be
committed and pushed manually (`git add -A && git commit ... && git push origin main`)
for GitHub Pages to redeploy. Confirm the deploy actually landed before telling
the user it's fixed — poll `https://davidtheking28-oss.github.io/stock-screener/`
for the change rather than assuming push = live.

---

## Tests
`py tests/run-tests.py` — loads the page in headless Chromium and asserts against
the **real in-page functions** (`applyFilters`, `computeRS`, `calcScore`, `SORTS`,
`_vcp`, `_rsLine`, `_ma200Rising`, `_powerPlayOK`), so there are no copies to
drift. Deterministic synthetic fixtures, no network. Setup once:
`py -m pip install playwright && py -m playwright install chromium`.

It is a required job in `.github/workflows/deploy.yml` — a red test blocks the
Pages deploy.

Run it after touching `applyFilters`, `computeRS`, `calcScore`, `SORTS`, the
`FIELD_PRESETS`/`SCREENER_DEFAULTS` tables, or the prefs migration chain. **Every
fix to filter or scoring logic belongs in `tests/assertions.js`, and the test must
be shown to fail when the fix is reverted.**

Two traps this suite has already caught:
- **A new default-ON toggle breaks unrelated fixtures.** The SEPA Trend-Template
  fixture disables every fundamental gate by name; adding `requireRevAccel`
  (default on) without adding it to that list turned the result set empty.
  Keep the disable list in that test in sync with the toggles in the HTML.
- **`daily-scan` reimplements the SEPA gates in TypeScript** and had silently
  drifted on five separate parameters. A test pins the client-side defaults so
  the divergence is visible — when you change a SEPA default, change
  `supabase/functions/daily-scan/index.ts` in the same commit.

---

## ⚠️ Don't reintroduce these regressions (fixed 2026-08-23)

Full criteria audit against the real Minervini / Qullamaggie definitions, with
a live 5,545-name scan used to measure each change before it shipped.

- **`daily-scan` reimplements `calcScore` too, and only the *filters* were
  pinned.** Its score sat at RS 40 / EPS 25 / rev 20 / high 15 long after the
  client moved to 35 / 25 / 15 / 15 + a 10-point `Perf.Y` term, and it still
  carried the `clamp(eps,0,300)` floor that scores a wiped-out -268% YoY the
  same as flat 0%. The nightly email therefore ranked the same day's results
  differently from the app. Both halves are now pinned term-by-term
  (`SEPA score: RS is worth 35`, …) — **a weight change fails the suite until
  `daily-scan` changes with it.** It also had no earnings-date gate at all.
- **Criterion #3 must not be enforced twice with two different tests.**
  `Perf.6M>0` in `applyFilters` was standing in for "SMA200 rising", but
  `validateExact` already runs the real slope (`_ma200Rising`) — the proxy was
  only rejecting names before the real check saw them. The proxy now runs only
  where the exact check cannot: no Supabase (no bars) or the `skipFund` pass
  that builds `ttUniverse` synchronously. **Do not delete that fallback** —
  `_ma200Rising` returns `null` for <222 bars, and without it criterion #3
  silently disappears for short-history names.
- **`_powerPlayOK`'s duration guard.** Checking only the drawdown depth passed
  a stock that peaked yesterday: nothing had happened since the high, so it
  looked maximally *tight*. Measured live — of 25 names passing on depth, **24
  had 0-8 bars since their run high**. Minervini's literal 3-4 weeks leaves
  exactly 1 result, so the threshold is the `consolWeeks` field (default 2
  weeks = 10 bars, "3 שבועות — מינרוויני" in the dropdown). Live after: 5.
  Since 2026-12-16 the run and the base have separate windows (one 55-bar window
  cut 8-week runs short) and the base starts at the first bar within 5% of the
  high. Run 100% / depth 25% / 2 weeks did not change. `POWER_ADR_MIN` (2%) drops
  buyouts. Cleanbase's source keeps the former measure (`oldWindow`/`asSource`).
- **The `growth` branch of `calcScore` was the one the ranking fix never
  reached.** Scoring on `epsQoq`/`revQoq` alone put BATRA (RS 62, year +23%,
  EPS YoY **-140%**) first and MU (RS 98, +726%, +1372%) third. QoQ still holds
  the majority (30+25) with RS 15 / `Perf.Y` 15 / EPS YoY 15 behind it.
  Every term is pinned individually — a combined assertion missed a dropped
  term during mutation testing.
- **Qullamaggie's thresholds were `move3Min:10` / `move6Min:20`** — he screens
  the market's *biggest gainers*, not anything that moved. Now 20/30 (v5
  migration, only-migrate-the-old-default). Live: 147 → 107.
  v6 raised 3M to 30 with ADR 4; v8 (2026-12-16) put 3M back to 20: a stock that
  ran and then based is under 30% by the breakout. Replay, 100 sessions: 28 → 43
  of 146 breakouts listed in advance, return vs SPY flat. 3M *or* 6M was rejected
  (list doubles, -0.8%). Cleanbase keeps 30 for this source (`asSource`).
- **`requireVCP` is off by default and that is deliberate.** `_vcp` was fully
  implemented but purely decorative, so the screener found Trend Template +
  fundamentals, never an actual base. Gating on it live takes 11 → 5. It is a
  setup filter, not a screen-wide criterion.
- **`GROWTH_SECTORS` was missing `Health Technology`** — biotech/pharma, where
  a large share of the fastest quarterly growers sit, was excluded from the one
  screener whose entire thesis is growth. Live: 70 → 85.
- **The VCP gate has no unit test.** It lives in `validateExact`, which needs
  Supabase and network; the headless suite runs off the raw local file where
  `HAS_SUPABASE` is false. It was verified in the browser against the live
  deploy instead (11 → 5, every survivor `contractions>=2 && tighteningOK`).
  A mutation deleting that line does **not** turn the suite red — check it by
  hand when touching `validateExact`.
- **Known, deliberate approximation: `computeRS` is not IBD's RS.** It ranks
  `0.4×Perf.3M + 0.3×Perf.6M + 0.3×Perf.Y` by percentile within the scanned
  universe; IBD weights four quarters 40/20/20/20 against the whole market. A
  name can be RS 72 here and 68 there. Not fixable without an IBD feed — don't
  "correct" it into a different arbitrary formula.

---

## ⚠️ Don't reintroduce these regressions (fixed 2026-08-11)

- **`loadUserData()` must not unconditionally `render()`.** It runs on every
  page load; `loadResultsCache()` has already drawn the table synchronously by
  the time it resolves. An unconditional rebuild here is a second, visible
  render pass a beat after the first — reads as "the screener reloading the
  stocks from scratch" on every visit. Only rebuild when the fetched watchlist
  or column prefs actually differ from what's already rendered (diff before
  redraw, not after).
- **Stale cached results (`loadResultsCache`, `stale` flag) must not
  auto-trigger `scan(true)`.** A page reload with a >30-min-old cache used to
  kick off a full market re-scan 600ms after load with no way to decline —
  losing the user's scroll position and place in the results every time the
  browser discarded and reloaded a backgrounded tab. Offer a one-click refresh
  instead (`_saveScroll`/`_restoreScroll` handle putting the user back where
  they were).
- **Filter inputs must save on every `input`/`change`, not only after a
  completed scan or preset click.** An edit made and then interrupted (get
  called away, navigate elsewhere) used to be silently lost, reverting to
  whatever was last scanned.
- **Scroll position lives on `#tableView`, not `window`** — the results table
  scrolls internally. Any scroll-restore logic has to target both.

---

## VCP screener (added 2026-08-24)

A seventh screener (`vcp`, "VCP / פריצה") that treats Minervini's Volatility
Contraction Pattern as the primary gate rather than an optional SEPA toggle.
Two-phase like SEPA/Power/Qulla: `applyFilters` does the cheap Trend Template
alignment, `validateExact` → `_vcpExactFail` measures the base from OHLC bars.

Non-obvious pieces, all of them found by measuring live rather than by reading:

- **`close > s50` is deliberately NOT part of the coarse pass.** The final
  contraction of a real VCP routinely undercuts the 50-day for a few days right
  before the pivot — the tightest and most actionable point in the pattern.
  Adding it drops exactly the setups the screener exists to find.
- **No-bars drops the row.** Unlike `_sepaExactFail`, there is no Perf.6M
  fallback: a "VCP candidate" that was never checked for a VCP is precisely
  what this screener must not show. A failed OHLC fetch is a dropped name, on
  purpose.
- **The score must be recomputed after `validateExact`.** Every term of it
  reads `r.vcp`, which only exists once that pass annotates the row. `scan()`
  scores right after `applyFilters`, so without the explicit rescore in the
  `.then()` the whole screener ranks on RS and EPS alone.
- **`_vcp().tighteningOK` compares only the LAST TWO legs.** That is fine as
  one narrowing gate stacked on the Trend Template's eight criteria, and far
  too loose as a screener's primary test: `_vcp` counts every ≥3% dip in a
  90-bar window, so a noisy drift yields 7-10 legs and passes on whichever two
  happen to shrink at the end. Measured live at that setting: GOOG, XOM, WELL
  and CSX topped the list — mega-cap noise, not bases. `_vcp` now also returns
  `depths` (purely additive; the SEPA toggle and the VCP column still read
  `tighteningOK`), and `_vcpExactFail` requires the newest leg to be the
  shallowest of the last `minC` (2026-12-16; until then every step had to
  shrink, which missed most real breakouts). Cleanbase's VCP source still uses
  the full order via `strictLegs`. **Do not swap that back for `tighteningOK`.**
- **The default is 3 contractions, not 2.** Measured on the same universe:
  2 → 129 names with sequences that are mostly noise (NTRA: 9.17, 9.34, 9.15,
  6.45); 3 → 45 with clean ones (CNK: 17.94, 6.93, 4.20); 4 → 13, which is
  Minervini's strictest reading and too sparse to be useful most days. Same
  call as Power Play's `consolWeeks`: expose it as a field, ship the practical
  default.
- **The panel-visibility CSS for `.f-vcp` is written negated**
  (`#filterPanel:not(.panel-vcp)`), unlike the six enumerated rules above it.
  Those list every panel by name, so an eighth screener would be invisible in
  all of them until appended to each line.

---

## Data accuracy — audited against Nasdaq (2026-08-24)

The screener has two upstream feeds and they are **not** equally trustworthy.
Verifying one against the other only proves consistency, so this audit went to
`api.nasdaq.com/api/quote/{sym}/historical` — the listing exchange — as the
arbiter. Results, and the three fixes they forced:

- **Prices are exact.** 30 of 30 sampled closes across 10 symbols matched
  Nasdaq's official history to the cent (0.000%). Everything derived from them
  — SMA50/150/200, EMA10/20, 52-week high/low, RS Rating — is therefore sound.
  Do not re-litigate this layer without a third-party source; TradingView vs
  Yahoo agreement is not evidence.
- **Yahoo's split adjustment is applied to some bars of a symbol and not
  others.** MNST really did split 2:1 in July 2026. Yahoo returned 21/07 and
  31/07 correctly ($47.23, $48.19) and 23/07 and 03/08 at exactly 2.00x
  ($93.56 vs the official $46.78) — volume halved on the same days — while
  reporting `splits: {}`, so there is no event to key off. `_barsSane()` now
  rejects a series that crosses price scale twice or more, and `validateExact`
  drops the row rather than falling back. **A single large jump is deliberately
  kept**: a real split in an unadjusted feed never reverts, and a genuine
  session can gap 35%+ (AMD did 23.7% in this same universe). Rate: ~0.5% of
  the universe, concentrated in recently-split names.
- **TradingView's `ADR` column understates the true 20-bar average daily
  range.** Confirmed from Nasdaq's own high/low: MSFT column 1.84 vs real 2.45,
  MU 5.25 vs 6.99. Median ratio 0.901 with a tail to 0.751, so the coarse
  gate's ×0.9 slack was cutting names that qualify (BA real 3.00, HCA real
  3.07, against a 3% threshold). Now ×0.75. The exact check still recomputes
  from bars, so this only widens the candidate set, never the final one.
- **TradingView's `Perf.6M` column is unreliable and was the only Qullamaggie
  criterion never re-verified.** Against Nasdaq: CRCT column 30.3% vs real
  20.5%, SIBN column 30.3% vs real 26.8% — both passed a 30% gate they do not
  meet. `_qullaExactOK` now measures the 3M and 6M moves from bars like every
  other gate it applies. Live effect: 118 → 110 results, all 5 verified
  violations gone. **Do not gate on Perf.3M/Perf.6M without re-measuring.**

Live counts before → after: SEPA 10→9, Power Play 6→5, VCP 45→46,
מומנטום שנתי 658→655, Qullamaggie 118→110. The small moves on the first four
are ordinary intraday drift plus corrupt-series drops, not a logic change.

One guard in `_qullaExactOK` (`n>=127` / `n>=64`) is documentation, not logic:
a negative array index yields `undefined`, so the comparison is `NaN < x` which
is already false. Mutation testing correctly reports it as uncoverable — that
is expected, not a gap to chase.

## Winners: beta gate off, volume up to 1.5x (2026-12-16)

Approved change away from the Finviz original. Replayed over 130 sessions, 274
breakouts in names up 100%+ on the year: listed the day before 57 -> 183, list
about 2.3x longer, 20-session return vs SPY -6.6% -> -4.1% (no proven edge).
The volume gate reads one session, so at 1x a name left the list on the day it
broke out. The fields still accept the old 1 / 1.

## Growth: one-off quarters and missing gross margin (2026-12-22)

Approved change away from the Finviz original. A reported quarterly EPS that
fails the gate passes anyway when analysts' current-year growth (`_estMem` y0)
is at least `epsQoqMin`; the `estCoarse` pre-pass lets those names through so
their estimates load. A missing gross margin (banks, insurers) is unknown, not
failing. Live names 60 -> about 75; thresholds untouched (loosening them mostly
adds names below the 200-day). cleanbase's growth source keeps the strict rule
(`opts.cleanbaseSource`), so "בסיס נקי" is unchanged. No historical replay: old
fundamentals are not stored.

## SEPA: uncomputable EPS growth is unknown (2026-12-22)

Approved. 100 names pass the Trend Template, 5 survive the fundamentals; 10 of the
100 had no EPS growth (loss a year ago), and 2 of those (HNGE, ETON) pass every
other gate. A missing EPS growth no longer fails the EPS gate (a computed weak
one still does); mirrored in daily-scan `applyClassicSEPA`. cleanbase's SEPA
source stays strict via `opts.cleanbaseSource`. Revenue and ROE still need data.

## Table fits mid-size windows (2026-12-23)
Between 681px and 1159px the table (1078px natural width) was wider than its container, and since `.table-wrap` stays `overflow-x: visible` above 680px (needed for the sticky header) the whole page scrolled sideways. Fix is CSS only: cells and headers carry `c-<key>` classes (`col()` and `th()`), and narrower windows get tighter padding and fewer secondary columns (first seen below 1160, ADR and revenue below 960, 1Y below 825, RS bar below 761). Do not give `.table-wrap` overflow-x:auto above 680px: it silently disables the sticky header. `tests/widths.js` measures table vs container at eight widths from 1100 down to 681; it must show 21 failures when the CSS block is removed.

## Download size (2026-12-27)

- `ohlc` POST takes `format:'packed'` (`ohlc/pack.ts`, decoded by `_unpackBars`),
  about half the bytes of plain bars. Opt-in: daily-scan and the journal read
  plain bars, so never make it the default.
- `_ensureUniverse()` is the only way to get the universe: memory, then
  IndexedDB (valid while the market stays closed), then one shared download that
  starts when the page goes idle. Calling `fetchUniverse()` directly brings back
  duplicate 1 MB downloads.
- Cards have no reserved tag row; `.gcard-chart { margin-top:auto }` is what keeps
  charts in one row aligned.
- Price batches send `have` (first day, last day, `_barsMark`) for the days already
  on the device; `packMissing` in `ohlc/pack.ts` answers with only the days around
  them (`keep:true`), and with the whole year when any stored price or volume
  differs. That comparison is the guard for splits and dividends: never replace it
  with a date-only check. `barsMark` exists in both files; change both together.
- The database is in Tokyo (ap-northeast-1) while functions run near the visitor, so
  price batches ask for `forceFunctionRegion=ap-northeast-1`. `scan-universe` stays
  near the visitor on purpose: it is usually answered from memory there.
- `market_cache` holds `ohlc:*` rows as one packed JSON string (`storeBars` /
  `loadBars`); rows with sub-dollar prices or holes stay plain arrays. Rolling back
  past this change means deleting the `ohlc:%` rows, older code cannot read them.
- The database returns at most 1000 rows per request whatever `limit` says; the
  nightly warm-up pages through them (`readAllKeys`).

## Smoothness (2026-12-27)

Measured with a 4x slower CPU at 390px. Each of these froze the page once:
- A moving gradient per placeholder cell was repainted every frame and took 11 of
  18 seconds of a scan. The placeholder has one opacity animation on the table.
- `validateExact` with prices in memory never waited; `_checkTurn()` gives the page
  a turn every 24ms, shared by all workers.
- Charts are built one per frame (`_ohlcNextFrame`).
- A coarse list longer than `COARSE_PAINT_MAX` is not painted before the check
  ends: VCP showed 514 rows and collapsed to 126.
- The table starts with 30 rows and doubles; 120 at once froze a sort.
- Scan progress is a percentage: the phone header has room for about 10 characters.
- TradingView's own start-up (about 2s on a slow phone) is outside our control; the
  window opens first, with a loading line.
