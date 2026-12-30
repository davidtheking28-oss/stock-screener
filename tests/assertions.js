/* Regression assertions for the screener's pure logic.
   Runs inside the loaded app page (via tests/run-tests.py) against the REAL
   in-page functions — no copies. Returns [{name, pass, detail}]. */
(async () => {
  const R = [];
  const check = (name, cond, detail) => R.push({ name, pass: !!cond, detail: cond ? '' : (detail || '') });

  // build a universe row from a {columnName: value} map, keyed into C
  const mkStock = (s, f) => {
    const d = [];
    for (const k in f) { if (C[k] == null) throw 'unknown column: ' + k; d[C[k]] = f[k]; }
    return { s, d };
  };
  const tickers = rows => rows.map(r => r.ticker).sort();
  const eqSet = (a, b) => a.length === b.length && a.slice().sort().every((x, i) => x === b.slice().sort()[i]);

  // ── _ma200Rising ──
  const mk = closes => closes.map((c, i) => ({ t: i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 }));
  check('_ma200Rising: steady uptrend → true',
    _ma200Rising(mk(Array.from({ length: 252 }, (_, i) => 100 + i * 0.4))) === true);
  check('_ma200Rising: recent breakdown → false',
    _ma200Rising(mk(Array.from({ length: 252 }, (_, i) => i < 212 ? 100 + i * 0.4 : 100 + 212 * 0.4 - (i - 212) * 3))) === false);
  check('_ma200Rising: <222 bars → null (unknown, kept)',
    _ma200Rising(mk(Array.from({ length: 100 }, (_, i) => 100 + i))) === null);

  // ── _powerPlayOK ──
  // The consolidation legs are >=10 bars: a Power Play is the run PLUS a base,
  // and a shorter tail now fails on duration rather than depth.
  const good = [].concat(Array(10).fill(50), Array.from({ length: 25 }, (_, i) => 50 + 60 * (i / 24)), Array.from({ length: 18 }, (_, i) => 110 - 14 * (i / 17)));
  const slowBase = [].concat(Array.from({ length: 25 }, (_, i) => 48 + i * 0.05), Array.from({ length: 20 }, (_, i) => 50 + 60 * (i / 19)), Array.from({ length: 16 }, (_, i) => 110 - 12 * (i / 15)));
  const deep = [].concat(Array(10).fill(50), Array.from({ length: 25 }, (_, i) => 50 + 60 * (i / 24)), Array.from({ length: 15 }, (_, i) => 110 - 44 * (i / 14)));
  const weak = [].concat(Array(20).fill(50), Array.from({ length: 30 }, (_, i) => 50 + 30 * (i / 29)), Array.from({ length: 8 }, (_, i) => 80 - 2 * (i / 7)));
  // Doubled and still going — nothing has consolidated yet. Depth alone reads
  // this as maximally tight (~0% off the high), which is exactly the hole the
  // duration guard closes.
  const fresh = [].concat(Array(15).fill(50), Array.from({ length: 30 }, (_, i) => 50 + 60 * (i / 29)), Array(3).fill(109));
  check('_powerPlayOK: 100%+ run + tight consolidation → true', _powerPlayOK(mk(good), 100) === true);
  check('_powerPlayOK: explosive move off a long base → true', _powerPlayOK(mk(slowBase), 100) === true);
  check('_powerPlayOK: deep (>25%) correction → false', _powerPlayOK(mk(deep), 100) === false);
  check('_powerPlayOK: only +60% (no doubling) → false', _powerPlayOK(mk(weak), 100) === false);
  check('_powerPlayOK: peaked days ago, no base yet → false', _powerPlayOK(mk(fresh), 100) === false);
  // Minervini's own 3-week reading leaves ~1 name on a live universe, so the
  // duration is a filter field. Both ends of it have to keep working.
  check('_powerPlayOK: duration threshold is configurable', _powerPlayOK(mk(good), 100, 25) === false && _powerPlayOK(mk(fresh), 100, 0) === true);
  // Depth alone can't tell a real pause from distribution — a stock churning
  // at the same shallow drawdown on RISING volume is being sold into, not
  // consolidating quietly. mk()'s flat v:1000 (used by every case above)
  // carries no volume signal either way, so it correctly doesn't fail on it —
  // this is the one case built to actually carry a signal.
  const mkVol = (closes, runVol, consolVol, splitAt) => closes.map((c, i) => (
    { t: i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: i < splitAt ? runVol : consolVol }));
  check('_powerPlayOK: consolidation volume HEAVIER than the run → false (distribution, not a pause)',
    _powerPlayOK(mkVol(good, 1000, 5000, 35), 100) === false);
  check('_powerPlayOK: consolidation volume genuinely lighter than the run → still true',
    _powerPlayOK(mkVol(good, 1000, 300, 35), 100) === true);
  // Same fix as the VCP dry-up check above: a today bar still mid-session
  // carries a volume spike that would flip the consolidation-volume check, but
  // only once the session actually closes.
  {
    const utcPP = s => Date.parse(s + 'Z');
    const ppBase = mkVol(good, 1000, 300, 35);
    const ppLastClose = ppBase[ppBase.length - 1].c;
    const ppSpike = { t: Math.floor(utcPP('2026-09-22T13:30:00') / 1000), o: ppLastClose, h: ppLastClose * 1.01, l: ppLastClose * 0.99, c: ppLastClose, v: 100000 };
    const ppWithToday = ppBase.concat([ppSpike]);
    check('_powerPlayOK: a partial today volume spike during market hours does not spoil the consolidation',
      _powerPlayOK(ppWithToday, 100, 10, utcPP('2026-09-22T15:00:00')) === true);
    check('_powerPlayOK: after the close, the same spike counts and breaks the pause',
      _powerPlayOK(ppWithToday, 100, 10, utcPP('2026-09-22T21:00:00')) === false);
  }
  // 2026-12-16: the run and the base have their own windows, and a marginal new high
  // does not restart the base. cleanbase's source keeps the former measure.
  {
    const ramp = Array.from({ length: 38 }, (_, i) => 50 + 60 * (i / 37));
    const longBase = mk([].concat(Array(60).fill(50), ramp, Array.from({ length: 28 }, (_, i) => 104 - (i % 4))));
    check('_powerPlayOK: an 8-week run followed by a 5-6 week base is not cut off',
      _powerPlayOK(longBase, 100) === true && _powerPlayOK(longBase, 100, 10, undefined, true) === false);
    const nudge = mk([].concat(Array(40).fill(50), Array.from({ length: 25 }, (_, i) => 50 + 60 * (i / 24)), Array.from({ length: 15 }, (_, i) => 108 - (i % 4)), [110.5, 110]));
    check('_powerPlayOK: a marginal new high does not restart the base',
      _powerPlayOK(nudge, 100) === true && _powerPlayOK(nudge, 100, 10, undefined, true) === false);
    const higher = mk([].concat(Array(40).fill(50), Array.from({ length: 25 }, (_, i) => 50 + 60 * (i / 24)), Array(15).fill(108), [118, 119]));
    check('_powerPlayOK: a clear new high is still a run in progress, not a base', _powerPlayOK(higher, 100) === false);
    const oldLow = mk([].concat(Array(40).fill(50), Array(45).fill(80), Array.from({ length: 10 }, (_, i) => 80 + 3 * i), Array(15).fill(106)));
    check('_powerPlayOK: a doubling that took longer than 8 weeks is not a Power Play', _powerPlayOK(oldLow, 100) === false);
    const g = mk(good);
    check('Power: a nearly frozen stock (buyout) is rejected, a moving one passes',
      _powerExactFail({ adrPct: 1.3 }, g, 100, 10, false) === true && _powerExactFail({ adrPct: 2.1 }, g, 100, 10, false) === false);
    check('Power: an unknown daily range is not a fail', _powerExactFail({ adrPct: null }, g, 100, 10, false) === false);
    check('Power as a cleanbase source keeps the former measure and no range floor',
      _powerExactFail({ adrPct: 1.3 }, g, 100, 10, true) === false && _powerExactFail({ adrPct: 5 }, longBase, 100, 10, true) === true
      && /_powerExactFail\(r, bars, runMin, consolBars, asSource\)/.test(validateExact.toString()));
    check('Power with no bars falls back to the performance columns',
      _powerExactFail({ adrPct: 5, perf3: 120, volD: 2, volM: 4 }, [], 100, 10, false) === false
      && _powerExactFail({ adrPct: 5, perf3: 60, volD: 2, volM: 4 }, [], 100, 10, false) === true);
  }
  {
    setScreener('power', true);
    check('Power Play default consolidation is 2 weeks', num('consolWeeks') === 2, 'got ' + num('consolWeeks'));
    setScreener('sepa', true);
  }

  // ── computeRS: monotonic in composite performance ──
  {
    const uni = [
      mkStock('r:A', { 'Perf.3M': 0, 'Perf.6M': 0, 'Perf.Y': 0 }),
      mkStock('r:B', { 'Perf.3M': 10, 'Perf.6M': 10, 'Perf.Y': 10 }),
      mkStock('r:C', { 'Perf.3M': 20, 'Perf.6M': 20, 'Perf.Y': 20 }),
    ];
    const m = computeRS(uni);
    check('computeRS: stronger perf → higher rank', m['r:C'] > m['r:B'] && m['r:B'] > m['r:A'], JSON.stringify(m));
  }

  // ── applyFilters: SEPA trend template isolates each criterion ──
  {
    setScreener('sepa', true);
    // Isolate the eight Trend Template criteria — every fundamental gate off.
    // Keep this list in sync when a toggle is added: requireRevAccel defaults
    // ON, and leaving it on made this fixture (which carries no revenue data)
    // fail with an empty result set.
    ['useFund', 'requireProfit', 'requireEpsAccel', 'requireRevAccel', 'requireMarginTrend', 'requireVCP']
      .forEach(id => { if ($(id)) $(id).checked = false; });
    const base = { close: 100, SMA50: 95, SMA150: 90, SMA200: 85, price_52_week_high: 115, price_52_week_low: 60,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, 'Perf.Y': 50, 'Perf.3M': 20, 'Perf.6M': 30,
      earnings_release_next_date: 0, sector: 'Technology Services', description: 'x', exchange: 'NASDAQ', 'Volatility.D': 2, 'Volatility.M': 5 };
    const uni = [
      mkStock('T:STRONGA', { ...base, name: 'STRONGA' }),
      mkStock('T:WEAKRS', { ...base, name: 'WEAKRS' }),
      mkStock('T:BELOWMA', { ...base, name: 'BELOWMA', close: 80 }),            // close < SMA50 → fails t5/t1
      mkStock('T:FARHIGH', { ...base, name: 'FARHIGH', price_52_week_high: 200 }), // >25% below high → fails t7
    ];
    const rsMap = { 'T:STRONGA': 85, 'T:WEAKRS': 50, 'T:BELOWMA': 85, 'T:FARHIGH': 85 };
    const out = tickers(applyFilters(uni, rsMap));
    check('applyFilters SEPA: keeps only the fully-compliant stock', eqSet(out, ['STRONGA']), 'got ' + JSON.stringify(out));
  }

  // ── applyFilters: Fundamental (growth) mirrors the Finviz screen ──
  {
    setScreener('growth', true);
    const base = { close: 50, SMA50: 40, SMA150: 40, SMA200: 40, price_52_week_high: 60, price_52_week_low: 30,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, description: 'x', exchange: 'NASDAQ', sector: 'Technology Services',
      earnings_per_share_diluted_yoy_growth_fq: 30, total_revenue_yoy_growth_fq: 30,
      earnings_per_share_diluted_fy: 2, earnings_per_share_forecast_next_fy: 3, gross_margin: 60 };
    const mk = (n, o) => mkStock('G:' + n, { ...base, name: n, ...o });
    const uni = [
      mk('GROWA', {}),
      mk('UTIL', { sector: 'Utilities' }),
      mk('LOWEPS', { earnings_per_share_diluted_yoy_growth_fq: 20 }),
      mk('LOWREV', { total_revenue_yoy_growth_fq: 20 }),
      mk('LOWGM', { gross_margin: 40 }),
      mk('NOGM', { gross_margin: null }),
      mk('NEGYR', { earnings_per_share_forecast_next_fy: 1.5 }),
      mk('LOWNEXT', { earnings_per_share_forecast_next_fy: 2.2 }),
      mk('NOEPS', { earnings_per_share_diluted_yoy_growth_fq: null }),
      mk('LOWMC', { market_cap_basic: 1e9 }),
    ];
    const out = tickers(applyFilters(uni, {}));
    check('applyFilters growth: all seven Finviz conditions, any sector, a missing gross margin is unknown not failing', eqSet(out, ['GROWA', 'UTIL', 'NOEPS', 'NOGM']), 'got ' + JSON.stringify(out));
    _estMem = { ESTUP: { y0: 40, y1: 35 }, ESTDOWN: { y0: 40, y1: 10 }, ESTLOSS: { y0: -3, y1: 50 } };
    const uni2 = [
      mk('ESTUP', { earnings_per_share_forecast_next_fy: 2.1 }),
      mk('ESTDOWN', {}),
      mk('ESTLOSS', {}),
      mk('NOEST', { earnings_per_share_forecast_next_fy: 2.1 }),
    ];
    const out2 = tickers(applyFilters(uni2, {}));
    check('applyFilters growth: analyst estimates decide both year gates, TradingView only stands in when they are missing', eqSet(out2, ['ESTUP']), 'got ' + JSON.stringify(out2));
    const coarse = tickers(applyFilters(uni2, {}, { estCoarse: true }));
    check('applyFilters growth: the estimate pre-pass keeps every name that passes the other gates', eqSet(coarse, ['ESTUP', 'ESTDOWN', 'ESTLOSS', 'NOEST']), 'got ' + JSON.stringify(coarse));
    _estMem = { ONEOFF: { y0: 53, y1: 40 }, WEAKYR: { y0: 10, y1: 40 } };
    const uni3 = [
      mk('ONEOFF', { earnings_per_share_diluted_yoy_growth_fq: -66 }),
      mk('WEAKYR', { earnings_per_share_diluted_yoy_growth_fq: -66 }),
    ];
    const out3 = tickers(applyFilters(uni3, {}));
    check('applyFilters growth: a failing reported quarter passes when analysts see 25%+ growth this year', eqSet(out3, ['ONEOFF']), 'got ' + JSON.stringify(out3));
    const strict = tickers(applyFilters(uni3.concat([mk('NOGM2', { gross_margin: null })]), {}, { cleanbaseSource: true }));
    check('applyFilters growth: cleanbase keeps the strict rule for its growth source', strict.length === 0, 'got ' + JSON.stringify(strict));
    _estMem = {};
  }

  {
    setScreener('sepa', true); $('useFund').checked = true;
    const sb = { close: 100, SMA50: 90, SMA150: 80, SMA200: 70, price_52_week_high: 105, price_52_week_low: 40, 'Perf.6M': 30, 'Perf.Y': 60,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, description: 'x', exchange: 'NASDAQ', sector: 'Technology Services',
      earnings_per_share_diluted_yoy_growth_fq: 60, total_revenue_yoy_growth_fq: 30, return_on_equity_fq: 30, net_margin: 10,
      earnings_per_share_diluted_ttm: 2, earnings_per_share_forecast_next_fy: 3 };
    const smk = (n, o) => mkStock('S:' + n, { ...sb, name: n, ...o });
    const suni = [smk('OK', {}), smk('NOEPS', { earnings_per_share_diluted_yoy_growth_fq: null }), smk('WEAK', { earnings_per_share_diluted_yoy_growth_fq: 10 })];
    const srs = { 'S:OK': 90, 'S:NOEPS': 90, 'S:WEAK': 90 };
    check('applyFilters sepa: EPS growth that cannot be computed is unknown, a weak one still fails', eqSet(tickers(applyFilters(suni, srs)), ['OK', 'NOEPS']), 'got ' + JSON.stringify(tickers(applyFilters(suni, srs))));
    check('applyFilters sepa: cleanbase keeps the strict rule for its SEPA source', eqSet(tickers(applyFilters(suni, srs, { cleanbaseSource: true })), ['OK']), 'got ' + JSON.stringify(tickers(applyFilters(suni, srs, { cleanbaseSource: true }))));
  }

  // ── applyFilters: finviz ("מומנטום שנתי") enforces "near the high" ──
  // The screen's own name/subtitle promise it, but nothing did until now —
  // fromHighPct only fed the score, never membership, so a stock could pass
  // 60%+ off its 52-week high with strong perf and price above both SMAs.
  {
    setScreener('finviz', true);
    const base = { close: 100, SMA50: 90, SMA200: 80, price_52_week_high: 120, price_52_week_low: 60,
      market_cap_basic: 5e9, average_volume_10d_calc: 5e6, average_volume_90d_calc: 5e6, volume: 5e6,
      'Perf.Y': 40, description: 'x', exchange: 'NASDAQ' };
    const uni = [
      mkStock('F:NEARHI', { ...base, name: 'NEARHI' }),                                    // ~17% off high — passes
      mkStock('F:FARHI', { ...base, name: 'FARHI', close: 60, SMA50: 55, SMA200: 50 }),     // 50% off high — fails
    ];
    const out = tickers(applyFilters(uni, { 'F:NEARHI': 80, 'F:FARHI': 80 }));
    check('applyFilters finviz: a stock far from its 52w high now fails', eqSet(out, ['NEARHI']), 'got ' + JSON.stringify(out));
  }

  // ── applyFilters: winners ("מנצחי השנה") — the five Finviz-style gates ──
  {
    setScreener('winners', true);
    const base = { close: 100, SMA50: 90, SMA200: 70, price_52_week_high: 105, price_52_week_low: 40,
      'High.1M': 104, beta_5_year: 1.5,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, average_volume_90d_calc: 1e6, volume: 6e5,
      'Perf.Y': 150, description: 'x', exchange: 'NASDAQ' };
    const uni = [
      mkStock('W:PASS', { ...base, name: 'PASS' }),
      mkStock('W:SLOW', { ...base, name: 'SLOW', 'Perf.Y': 60 }),
      mkStock('W:FARHI', { ...base, name: 'FARHI', 'High.1M': 130 }),
      mkStock('W:LOWBETA', { ...base, name: 'LOWBETA', beta_5_year: 0.8 }),
      mkStock('W:HOTVOL', { ...base, name: 'HOTVOL', volume: 2e6 }),
      mkStock('W:THIN', { ...base, name: 'THIN', average_volume_10d_calc: 5e4, average_volume_90d_calc: 5e4 }),
      mkStock('W:NOBETA', { ...base, name: 'NOBETA', beta_5_year: null }),
    ];
    uni.push(mkStock('W:BUSY', { ...base, name: 'BUSY', volume: 1.4e6 }));
    const rs = {}; uni.forEach(u => { rs[u.s] = 80; });
    const byDefault = tickers(applyFilters(uni, rs));
    check('winners defaults: low or missing beta and volume up to 1.5x stay listed', eqSet(byDefault, ['PASS', 'LOWBETA', 'NOBETA', 'BUSY']), 'got ' + JSON.stringify(byDefault));
    setFieldValue($('winBetaMin'), 1); setFieldValue($('winRelVolMax'), 1);
    const out = tickers(applyFilters(uni, rs));
    check('applyFilters winners: with beta 1 and volume 1 chosen, only the stock passing all five gates survives', eqSet(out, ['PASS']), 'got ' + JSON.stringify(out));
    setScreener('winners', true);
    const bars = (hi, n=60) => Array.from({ length: n }, (_, i) => ({ t: i, o: 100, h: i === 5 ? hi : 101, l: 99, c: 100, v: 1 }));
    const gappy = Array.from({ length: 60 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: i < 20 ? 100 : i < 40 ? 140 : 192, v: 1 }));
    const flip = Array.from({ length: 60 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: i % 2 ? 50 : 100, v: 1 }));
    check('_barsSane: two real +40% earnings gaps in a year are kept (ANF, KOD, CRSR)', _barsSane(gappy) === true);
    check('_barsSane: a series that flips between split-sized scales is still rejected', _barsSane(flip) === false);
    check('_high50: highest high of the LAST 50 sessions, ignoring older spikes', _high50(bars(500)) === 101 && _high50(bars(500, 55)) === 500);
    check('_winnersNearHigh: 0-10% below the 50-day high passes, further fails',
      _winnersNearHigh(95, 100, 10) === true && _winnersNearHigh(89, 100, 10) === false && _winnersNearHigh(100, 100, 10) === true);
    check('winners: relative volume is today over the 3-month average (Finviz), not the 10-day average',
      applyFilters([mkStock('W:R', { ...base, name: 'R', volume: 5e5, average_volume_10d_calc: 1e5 })], { 'W:R': 80 })[0]?.rvol === 0.5);
    check('winners defaults: price and market cap are Any, as on Finviz', SCREENER_DEFAULTS.winners.priceMin === 0 && SCREENER_DEFAULTS.winners.mcMin === 0);
    const row = applyFilters([mkStock('W:PASS', { ...base, name: 'PASS' })], { 'W:PASS': 80 })[0];
    check('winners score: a stock on its high with a year +150% scores above one 20% off', calcScore(row, 'winners') > calcScore({ ...row, fromHighPct: -20, perfY: 110 }, 'winners'));
    setScreener('sepa', true);
  }

  // ── market breadth chip: share above the 200-day average, not the full template ──
  {
    _paintBreadth(46, 16);
    const lbl = document.getElementById('breadthLabel');
    check('breadth chip: 46% above the 200DMA reads as a middling tape, not weak',
      lbl.textContent === '46% מעל ממוצע 200' && lbl.style.color === 'var(--yellow)', lbl.textContent + ' ' + lbl.style.color);
    _paintBreadth(30, 10);
    check('breadth chip: under 40% above the 200DMA is weak', lbl.style.color === 'var(--red)');
    _paintBreadth(60, 30);
    check('breadth chip: 55%+ above the 200DMA is broad', lbl.style.color === 'var(--green)');
  }

  // ── cleanbase: "master swing setup - range breakout" ──
  {
    const path = pts => { const out = []; for (let q = 1; q < pts.length; q++) { const [i0, v0] = pts[q - 1], [i1, v1] = pts[q]; for (let i = i0; i < i1; i++) out.push(v0 + (v1 - v0) * (i - i0) / (i1 - i0)); } out.push(pts[pts.length - 1][1]); return out; };
    const bars = cl => cl.map((c, i) => ({ t: i * 86400, o: c, h: c * 1.004, l: c * 0.996, c, v: 1000 }));
    // 60 bars of run, then a 30-bar range under a flat 80 ceiling touched three times, higher lows
    const range = [[0, 50], [60, 76], [63, 80], [68, 76.8], [73, 80], [79, 77.5], [84, 80], [89, 78.5]];
    const forming = _rangeBreakout(bars(path(range)));
    check('range setup: three touches of a flat ceiling above the 21DMA, price under it -> forming', forming?.kind === 'forming' && forming.touches >= 3, JSON.stringify(forming));
    const broke = _rangeBreakout(bars(path([...range, [90, 81.6]])));
    check('range setup: the first close above the ceiling -> breakout (entry 1)', broke?.kind === 'breakout' && broke.since === 0, JSON.stringify(broke));
    const trend = path([[0, 50], [120, 130]]);
    check('range setup: a plain uptrend riding the 21DMA is not a range', _rangeBreakout(bars(trend)) === null);
    const pegged = path([[0, 50], [60, 76], [61, 80], [100, 80]]);
    check('range setup: a stock pegged at one price (deal price) is not a range', _rangeBreakout(bars(pegged)) === null);
    const twoTouches = path([[0, 50], [60, 76], [63, 80], [70, 77], [78, 80], [89, 78.5]]);
    check('range setup: fewer than three touches of the ceiling is not enough', _rangeBreakout(bars(twoTouches)) === null);
    const fell = path([...range.slice(0, -1), [89, 78.5], [90, 70]]);
    check('range setup: a range that has broken DOWN is not a setup', _rangeBreakout(bars(fell)) === null);
    const stairs = path([[0, 50], [60, 76], [63, 80], [66, 77.4], [67, 80.9], [74, 78.3], [75, 81.8], [89, 80.5]]);
    check('range setup: rising steps that keep closing above the earlier highs are a staircase, not a flat ceiling',
      _rangeBreakout(bars(stairs)) === null, JSON.stringify(_rangeBreakout(bars(stairs))));
    const dipped = path([...range, [91, 70], [94, 77], [95, 81.6]]);
    check('range setup: a range that broke down and then bounced above the ceiling is not a clean breakout',
      _rangeBreakout(bars(dipped))?.kind !== 'breakout');
    check('range setup: too little history is not judged', _rangeBreakout(bars(path([[0, 50], [40, 60]]))) === null);
    check('range setup: a high-flying breakout more than 4% over the ceiling is chasing, not entry 1',
      _rangeBreakout(bars(path([...range, [90, 86]])))?.kind !== 'breakout');
    const gsrc = _cleanbaseExactFail.toString();
    check('cleanbase exact gate tries the range setup', /_rangeSetup\(doneT\)/.test(gsrc));
    const hr = path([[0, 40], [60, 60], [70, 90], [75, 80], [82, 62], [95, 76], [110, 88], [119, 89.8]]);
    check('prior-high retest: ran 20%+, fell 8-35%, back under the old high -> highretest',
      _priorHighRetest(bars(hr))?.kind === 'highretest', JSON.stringify(_priorHighRetest(bars(hr))));
    check('prior-high retest: a stock still 8% under its high is not there yet',
      _priorHighRetest(bars(path([[0, 40], [60, 60], [70, 90], [82, 62], [119, 82]]))) === null);
    check('prior-high retest: a stock already 8% over its old high is chasing',
      _priorHighRetest(bars(path([[0, 40], [60, 60], [70, 90], [82, 62], [110, 88], [119, 98]]))) === null);
    check('prior-high retest: a drop of only 5% is a flag, not a base',
      _priorHighRetest(bars(path([[0, 40], [60, 60], [70, 90], [78, 85.5], [119, 89]]))) === null);
    const fall = Array.from({ length: 260 }, (_, i) => i < 200 ? 200 - i * 0.5 : 100 + (i - 200) * 0.9);
    check('cleanbase: a falling 200-day average is rejected unless the stock is back at a prior high',
      _cleanbaseExactFail({ via: ['finviz'] }, bars(fall), {}) === true && /_priorHighRetest\(_completedBars\(bars\)\)/.test(gsrc));
    check('prior-high retest: a plain uptrend making new highs is not a retest',
      _priorHighRetest(bars(path([[0, 50], [119, 130]]))) === null);
    const rowR = { via: ['range'], vcp: null };
    const flatBars = bars(path([...range, [90, 86]]));
    check('a range-only candidate is rejected unless it has a range setup',
      _cleanbaseExactFail({ ...rowR }, bars(path([[100, 100]])), {}) === true);
    check('the range-only path never accepts the tight/quiet/thrust paths',
      /rangeOnly/.test(gsrc) && /r\.via\[0\]==='range'/.test(gsrc));
    check('cleanbase pool adds trending names for the range setup', /r\.via=\['range'\]/.test(_cleanbaseUniverse.toString()));
  }

  // ── applyFilters: Commodities fixed-ticker membership ──
  {
    setScreener('commodities', true);
    const base = { close: 200, SMA50: 190, SMA150: 180, SMA200: 170, price_52_week_high: 210, price_52_week_low: 150,
      average_volume_10d_calc: 1e6, volume: 1e6, description: 'x', exchange: 'ARCA' };
    const uni = [
      mkStock('C:GLD', { ...base, name: 'GLD' }),
      mkStock('C:AAPL', { ...base, name: 'AAPL' }),
    ];
    const out = tickers(applyFilters(uni, {}));
    check('applyFilters commodities: only listed tickers', eqSet(out, ['GLD']), 'got ' + JSON.stringify(out));
  }

  // ── _vcp ──
  {
    // helper: build bars with an explicit volume series
    const mkv = (closes, vols) => closes.map((c, i) => ({
      t: i * 86400, o: c, h: c * 1.005, l: c * 0.995, c,
      v: vols ? vols[i] : 1000
    }));
    // Three contractions, each shallower: -20%, -12%, -6%, volume drying up.
    const leg = (from, to, len) => Array.from({ length: len }, (_, i) => from + (to - from) * (i / (len - 1)));
    const vcpCloses = [].concat(
      leg(100, 140, 30),  // advance
      leg(140, 112, 12),  // -20%
      leg(112, 138, 12),
      leg(138, 121, 10),  // -12%
      leg(121, 139, 10),
      leg(139, 131, 8)    // -6%
    );
    const vcpVols = [].concat(
      Array(30).fill(2000), Array(12).fill(1800), Array(12).fill(1400),
      Array(10).fill(1100), Array(10).fill(900), Array(8).fill(500)
    );
    const v = _vcp(mkv(vcpCloses, vcpVols));
    check('_vcp: successive shallower pullbacks → >=2 contractions', v && v.contractions >= 2,
      'got ' + JSON.stringify(v));
    check('_vcp: last contraction tighter than the previous → tighteningOK', v && v.tighteningOK === true,
      'got ' + JSON.stringify(v));
    check('_vcp: volume drying into the pivot → volDryUp', v && v.volDryUp === true,
      'got ' + JSON.stringify(v));
    check('_vcp: pivot is the base high, price below it → negative distToPivot',
      v && v.distToPivot < 0, 'got ' + JSON.stringify(v));

    // Widening pullbacks (-6% then -20%) must NOT read as tightening.
    const wide = [].concat(leg(100, 140, 30), leg(140, 132, 10), leg(132, 141, 10), leg(141, 113, 12));
    const wv = _vcp(mkv(wide));
    check('_vcp: widening pullbacks → tighteningOK false', wv && wv.tighteningOK === false,
      'got ' + JSON.stringify(wv));

    check('_vcp: too few bars → null', _vcp(mkv(leg(100, 110, 20))) === null);

    // A straight run-up with no pullback has nothing to contract.
    const straight = _vcp(mkv(leg(100, 180, 80)));
    check('_vcp: uninterrupted advance → no real contractions',
      straight && straight.contractions === 0, 'got ' + JSON.stringify(straight));

    // A mid-session spike in volume on today's still-open bar must not read as
    // the dry-up breaking — the coarse checks already fixed this for cleanbase
    // via _completedBars, but the VCP screener's own dry-up gate reads _vcp
    // directly and never got the same fix.
    const utcVcp = s => Date.parse(s + 'Z');
    const vcpBars = mkv(vcpCloses, vcpVols);
    const lastVcpClose = vcpBars[vcpBars.length - 1].c;
    const vcpSpike = { t: Math.floor(utcVcp('2026-09-22T13:30:00') / 1000), o: lastVcpClose, h: lastVcpClose * 1.02, l: lastVcpClose * 0.98, c: lastVcpClose, v: 50000 };
    const vcpWithToday = vcpBars.concat([vcpSpike]);
    check('_vcp: a partial today volume spike during market hours is ignored by the dry-up check',
      _vcp(vcpWithToday, 90, utcVcp('2026-09-22T15:00:00'))?.volDryUp === true,
      'got ' + JSON.stringify(_vcp(vcpWithToday, 90, utcVcp('2026-09-22T15:00:00'))));
    check('_vcp: after the close, the same spike counts and breaks the dry-up',
      _vcp(vcpWithToday, 90, utcVcp('2026-09-22T21:00:00'))?.volDryUp === false,
      'got ' + JSON.stringify(_vcp(vcpWithToday, 90, utcVcp('2026-09-22T21:00:00'))));
  }

  // ── cleanbase: a contracting base, then a strong up day on high volume
  // followed by a quiet pullback — the one pattern the user picked
  // (2026-09-27, DIOD/SIMO), over a steady quiet decline (TX), fully dried-up
  // volume (IESC) and a quiet drift up (ROST).
  {
    // An advance, then a base whose swings shrink under its own high.
    const base = Array.from({ length: 250 }, (_, i) => {
      const j = i - 200, c = i < 200 ? 100 + i * 0.4 : 179.6 * (1 - 0.08 * (1 - j / 50) * (1 + Math.sin(j / 2)) / 2);
      return { t: i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 };
    });
    // tail: [move, range, volume] per session
    const withTail = days => {
      let c = base[base.length - 1].c;
      return base.concat(days.map(([m, r, v], i) => { c = c * (1 + m); return { t: (250 + i) * 86400, o: c, h: c * (1 + r), l: c * (1 - r), c, v }; }));
    };
    const quiet = withTail([[0, 0.004, 900], [0.02, 0.008, 1800], [-0.003, 0.004, 700], [-0.003, 0.004, 600], [-0.003, 0.004, 500]]);
    const steady = withTail([[-0.003, 0.004, 950], [-0.003, 0.004, 800], [-0.003, 0.004, 650], [-0.003, 0.004, 500], [-0.003, 0.004, 350]]);
    const lightThrust = withTail([[0, 0.004, 900], [0.02, 0.008, 900], [-0.003, 0.004, 700], [-0.003, 0.004, 600], [-0.003, 0.004, 500]]);
    const noPause = withTail([[0, 0.004, 900], [0.017, 0.008, 1800], [-0.003, 0.004, 700], [0.011, 0.004, 600], [-0.003, 0.004, 500]]);
    // Fixtures that end above the base would trip newHigh first; starting them
    // after a 3% drop keeps each one failing on its own rule only.
    const low = days => withTail([[-0.03, 0.004, 800], ...days]);
    const drift = low([[0, 0.004, 900], [0.017, 0.008, 1800], [0.0045, 0.004, 700], [0.0045, 0.004, 600], [0.0045, 0.004, 500]]);
    const rise = low([[0.006, 0.004, 700], [0.006, 0.004, 700], [0.006, 0.004, 700], [0.006, 0.004, 700], [0.006, 0.004, 700]]);
    // MDB/GFF/PWR (2026-09-27): real thrust+pullback setups the original
    // 1.0/0.25 cutoffs excluded — one pullback day a bit wider than usual,
    // and price recovering partway (not all the way) back toward the thrust
    // close. User confirmed these should pass; loosened to 1.2/0.6.
    const looserPause = withTail([[0, 0.004, 900], [0.017, 0.008, 1800], [-0.007, 0.0116, 700], [0.007, 0.004, 600], [0.007, 0.004, 500]]);
    const heavyPb = withTail([[0, 0.004, 900], [0.02, 0.008, 1800], [-0.003, 0.004, 2000], [-0.003, 0.004, 300], [-0.003, 0.004, 300]]);
    const busyPb = low([[0, 0.004, 900], [0.02, 0.008, 1800], [-0.003, 0.004, 1300], [-0.003, 0.004, 1300], [-0.003, 0.004, 1300]]);
    const widePb = low([[0, 0.004, 900], [0.02, 0.008, 1800], [-0.003, 0.0145, 700], [-0.003, 0.004, 600], [-0.003, 0.004, 500]]);
    const lastDay = withTail([[0, 0.004, 900], [-0.003, 0.004, 800], [-0.003, 0.004, 700], [-0.003, 0.004, 600], [0.02, 0.008, 1800]]);

    const tp = _thrustPullback(quiet);
    check('_thrustPullback: finds the up day and measures the quiet days after it',
      tp && tp.days === 3 && tp.move >= 0.8 && tp.vol >= 1.1 && tp.pbRangeMax <= 1 && tp.pbVolAvg < 1, 'got ' + JSON.stringify(tp));
    check('_thrustPullback: no qualifying up day → null', _thrustPullback(steady) === null);
    check('_weakPullback: too little history → null', _weakPullback(base.slice(0, 30)) === null);
    const wp = _weakPullback(quiet);
    check('_weakPullback: a tight last 10 sessions reads as a small spanRatio', wp && wp.spanRatio < 0.5, 'got ' + JSON.stringify(wp));

    const row = (depths, dist = -3, via = ['vcp'], dollarVol = 100e6) => ({ via, dollarVol, vcp: { contractions: depths.length, depths, lastDepth: depths[depths.length - 1], distToPivot: dist } });
    const knsa = [11.05, 5.23, 13.9, 4.82, 5.63, 4.81, 5.21, 8.52, 6.64]; // real depths, old noisy legs
    const g = { minC: 3, maxDepth: 12, maxBelow: 10 };
    // The thrust pattern is judged 6% under the pivot, outside the quiet
    // pattern's 4% window, so each thrust fixture tests the thrust rules alone.
    const far = row(knsa, -6);
    check('cleanbase: up day on volume, then a quiet pullback, on a contracting base passes',
      _cleanbaseExactFail(far, quiet, g) === false, 'got ' + JSON.stringify(_thrustPullback(quiet)));
    check('cleanbase: a steady quiet decline with no up day is not the pattern (TX)',
      _cleanbaseExactFail(far, steady, g) === true);
    check('cleanbase: an up day on ordinary volume is not a thrust (MUFG/SMFG)',
      _cleanbaseExactFail(far, lightThrust, g) === true);
    check('cleanbase: another strong up day in the pullback is not a pause',
      _cleanbaseExactFail(far, noPause, g) === true);
    check('cleanbase: drifting back above the up-day close is a continuation, not a pullback',
      _cleanbaseExactFail(far, drift, g) === true, 'got ' + JSON.stringify(_thrustPullback(drift)));
    check('cleanbase: a pullback with one somewhat-wide day and partial recovery still passes (MDB/GFF/PWR)',
      _cleanbaseExactFail(far, looserPause, g) === false, 'got ' + JSON.stringify(_thrustPullback(looserPause)));
    check('cleanbase: a pullback day heavier than the thrust is selling, not a pause',
      _cleanbaseExactFail(far, heavyPb, g) === true);
    check('cleanbase: a pullback busier than usual on average is not a pause',
      _cleanbaseExactFail(far, busyPb, g) === true, 'got ' + JSON.stringify(_thrustPullback(busyPb)));
    check('cleanbase: a wide candle in the pullback is not quiet',
      _cleanbaseExactFail(far, widePb, g) === true, 'got ' + JSON.stringify(_thrustPullback(widePb)));
    check('cleanbase: an up day on the very last session has no pullback yet',
      _cleanbaseExactFail(far, lastDay, g) === true);
    check('cleanbase: the newest pullback being the deepest of the last three is not a contraction',
      _cleanbaseExactFail(row([5, 6, 9], -6), quiet, g) === true);
    check('cleanbase: too deep a current pullback is rejected',
      _cleanbaseExactFail(row([20, 15, 13], -6), quiet, g) === true);
    check('cleanbase: already broken out past the pivot is rejected',
      _cleanbaseExactFail(row(knsa, 3), quiet, g) === true);
    check('cleanbase: no bars drops the row', _cleanbaseExactFail(row(knsa), null, g) === true);
    // FTNT/SMFG: the last 10 sessions' range ~0.6x the prior base's.
    const wide = quiet.map((b, i, a) => i >= a.length - 10 && i < a.length - 5 ? { ...b, h: b.c * 1.15, l: b.c * 0.85 } : b);
    check('cleanbase: last 10 sessions as wide as the prior base is not a contraction',
      _cleanbaseExactFail(row(knsa), wide, g) === true, 'got ' + JSON.stringify(_weakPullback(wide)));
    // ITGR: a merger-pinned stock is "quiet" only because it no longer moves.
    const frozen = quiet.map((b, i, a) => i < a.length - 20 ? b : { ...b, h: b.c * 1.0015, l: b.c * 0.9985 });
    check('cleanbase: a stock that barely moves (merger-pinned) is rejected',
      _cleanbaseExactFail(row(knsa), frozen, g) === true, 'got ' + JSON.stringify(_weakPullback(frozen)));
    // RDVT/FTNT: a fresh new high re-anchors the pivot, so the dip from it
    // looks like a base when it is really a breakout.
    const brk = quiet.map((b, i, a) => i >= a.length - 15 && i < a.length - 10 ? { ...b, h: 179.6 * 1.05 } : b);
    check('cleanbase: a new high >2% above the base in the last 15 sessions is a breakout, not a base',
      _cleanbaseExactFail(row(knsa), brk, g) === true, 'got ' + JSON.stringify(_weakPullback(brk)));
    // The other pattern (2026-09-27): 31 of the user's 33 logged missed entries
    // had no thrust day — the day before entry was quiet, sideways and within
    // ~4% of the pivot. Measured against the rejected TX (net -1.25 ADR),
    // KNSA (-0.91), ROST (+1.83), MUFG (a 3.2-ADR day), IESC/NESR (-5%/-4.5%).
    const sideways = withTail([[0.002, 0.004, 800], [-0.002, 0.004, 700], [0.002, 0.004, 900], [-0.002, 0.004, 700], [0.002, 0.004, 800]]);
    const spike = withTail([[0.002, 0.004, 800], [-0.002, 0.004, 700], [-0.025, 0.004, 900], [0.03, 0.004, 700], [0.002, 0.004, 800]]);
    // Far below an old high, so only the quiet path (with its strict-source rule) applies.
    const sidewaysFar = sideways.map((x, i) => i === 10 ? { ...x, h: 300 } : x);
    const qp = _quietPause(sideways);
    check('_quietPause: measures the last sessions in ADRs', qp && qp.moveMax < 0.5 && Math.abs(qp.net) < 0.5, 'got ' + JSON.stringify(qp));
    check('cleanbase: quiet sideways candles near the pivot pass without a thrust (TWLO/UFCS/BOKF)',
      _cleanbaseExactFail(row(knsa), sideways, g) === false, 'got ' + JSON.stringify(_quietPause(sideways)));
    check('cleanbase: quiet candles via the momentum/fundamental screens alone are not enough (KO/MRK/JNJ)',
      _cleanbaseExactFail(row(knsa, -3, ['finviz', 'growth']), sidewaysFar, g) === true);
    check('cleanbase: the same names do count on a tight base right under the 52-week high (AAPL/XOM, user 2026-10-08)',
      _cleanbaseExactFail(row(knsa, -3, ['finviz', 'growth']), sideways, g) === false);
    check('cleanbase: quiet candles on a thinly-traded name are not proof of real participation (PLPC)',
      _cleanbaseExactFail(row(knsa, -3, ['vcp'], 28.5e6), sideways, g) === true);
    check('cleanbase: the same quiet candles pass once volume clears the floor (NTAP)',
      _cleanbaseExactFail(row(knsa, -3, ['vcp'], 484.9e6), sideways, g) === false);
    check('cleanbase: a thrust still counts via the momentum screen alone (PWR/MDB/RGLD)',
      _cleanbaseExactFail(row(knsa, -6, ['finviz']), quiet, g) === false);
    check('cleanbase: the same quiet candles more than 4% under the pivot are not ready yet (IESC/NESR)',
      _cleanbaseExactFail(row(knsa, -5), sideways, g) === true);
    const nsitRow = row([5, 6, 9], -2);
    check('cleanbase: a tight base near the high passes without a textbook VCP leg sequence (NSIT)',
      _cleanbaseExactFail(nsitRow, sideways, g) === false && nsitRow.pause?.kind === 'tight', JSON.stringify(nsitRow.pause));
    check('cleanbase: a steady decline is not quiet sideways (TX/KNSA)',
      _cleanbaseExactFail(row(knsa), steady, g) === true, 'got ' + JSON.stringify(_quietPause(steady)));
    check('cleanbase: drifting up is not quiet sideways (ROST)',
      _cleanbaseExactFail(row(knsa), rise, g) === true, 'got ' + JSON.stringify(_quietPause(rise)));
    check('cleanbase: a big candle in the last three sessions is not quiet (MUFG)',
      _cleanbaseExactFail(row(knsa), spike, g) === true, 'got ' + JSON.stringify(_quietPause(spike)));
    const scored = t => calcScore({ rs: 90, eps: 20, vcp: row(knsa).vcp, pullback: { spanRatio: 0.3 }, pause: t }, 'cleanbase');
    check('cleanbase: quieter pullbacks rank above noisier ones',
      scored({ volAvg: 0.5, rangeMax: 0.5 }) > scored({ volAvg: 0.95, rangeMax: 0.95 }));
  }

  // ── cleanbase draws its candidates from every other screener, each judged
  // on its OWN default criteria (user, 2026-09-27: "they must meet their own
  // screener's criteria, not just weak falling candles").
  {
    setScreener('cleanbase', true);
    const panelRs = num('rsMin');
    _asScreener = 'power';
    const powerRs = num('rsMin'), fundDefault = chk('useFund');
    _asScreener = null;
    check('_asScreener: num() reads the named screener defaults, not the live panel',
      powerRs === SCREENER_DEFAULTS.power.rsMin && num('rsMin') === panelRs, 'got ' + powerRs + ' / ' + num('rsMin'));
    check('_asScreener: chk() reads a checkbox default, not its live state',
      fundDefault === $('useFund').defaultChecked);

    const base = { close: 50, SMA50: 40, SMA150: 40, SMA200: 40, price_52_week_high: 60, price_52_week_low: 30,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, description: 'x', exchange: 'NASDAQ',
      earnings_per_share_diluted_yoy_growth_fq: 30, total_revenue_yoy_growth_fq: 30,
      earnings_per_share_diluted_fy: 2, earnings_per_share_forecast_next_fy: 3, gross_margin: 60 };
    const uni = [
      mkStock('U:GROWA', { ...base, name: 'GROWA', sector: 'Technology Services' }),
      mkStock('U:NOPE', { ...base, name: 'NOPE', sector: 'Utilities', gross_margin: 10 }),
      mkStock('U:EARN', { ...base, name: 'EARN', sector: 'Technology Services', earnings_release_next_date: Date.now() / 1000 + 2 * 86400 }),
    ];
    const realExact = validateExact, strictSeen = [];
    validateExact = (...a) => { strictSeen.push(a[4]); return realExact(...a); };
    const pool = await _cleanbaseUniverse(uni, { 'U:GROWA': 85, 'U:NOPE': 85, 'U:EARN': 85 });
    validateExact = realExact;
    check('cleanbase pool: its VCP source keeps the full shrinking order, the VCP screener does not',
      strictSeen.length === CLEANBASE_SOURCES.length && strictSeen.every(x => x === true)
      && /asSource=false\)/.test(realExact.toString()) && /reqDryUp:chk\('vcpDryUp'\), strictLegs:asSource\}/.test(realExact.toString()),
      'got ' + JSON.stringify(strictSeen));
    const growa = pool.find(r => r.ticker === 'GROWA');
    check('cleanbase pool: a stock passing another screener on its own criteria is a candidate, tagged with it',
      growa && growa.via.includes('growth'), 'got ' + JSON.stringify(pool.map(r => [r.ticker, r.via])));
    check('cleanbase pool: a stock passing no screener is not a candidate',
      !pool.some(r => r.ticker === 'NOPE'));
    check("cleanbase pool: cleanbase's own panel (earnings in 2 days vs a 5-day block) still filters the pool",
      !pool.some(r => r.ticker === 'EARN'), 'got ' + JSON.stringify(pool.map(r => r.ticker)));
    check('cleanbase pool: running every screener leaves the live panel untouched',
      activeScreener === 'cleanbase' && num('rsMin') === panelRs && _asScreener === null);
    setScreener('sepa', true);
  }

  // ── 1y bar cache: kept until the next US session opens, not just 30 min —
  // sessionStorage held only 186 of 516 symbols (quota), so every reload
  // re-downloaded ~330 (measured 2026-09-27).
  {
    const utc = s => Date.parse(s + 'Z');
    check('_closedSessionKey: Saturday belongs to Friday\'s close', _closedSessionKey(utc('2026-09-26T16:00:00')) === '2026-09-25');
    check('_closedSessionKey: market hours have no closed-session key', _closedSessionKey(utc('2026-09-22T14:00:00')) === null);
    check('_closedSessionKey: after the close it is that day', _closedSessionKey(utc('2026-09-22T21:00:00')) === '2026-09-22');
    check('_resultsBehindSession: a scan from mid-session is behind once that session closes',
      _resultsBehindSession(utc('2026-09-22T16:00:00'), utc('2026-09-22T21:00:00')) === true);
    check('_resultsBehindSession: last night\'s scan is current pre-market',
      _resultsBehindSession(utc('2026-09-22T23:00:00'), utc('2026-09-23T12:00:00')) === false);
    check('_resultsBehindSession: Friday evening\'s scan is current all weekend',
      _resultsBehindSession(utc('2026-09-25T22:00:00'), utc('2026-09-27T15:00:00')) === false);
    check('_resultsBehindSession: two-day-old scan is behind',
      _resultsBehindSession(utc('2026-09-21T23:00:00'), utc('2026-09-23T12:00:00')) === true);
    check('_resultsBehindSession: intraday is left to the 30-minute stale link',
      _resultsBehindSession(utc('2026-09-22T14:00:00'), utc('2026-09-22T18:00:00')) === false);
    check('_closedSessionKey: pre-market it is the previous weekday', _closedSessionKey(utc('2026-09-22T12:00:00')) === '2026-09-21'
      && _closedSessionKey(utc('2026-09-21T12:00:00')) === '2026-09-18', 'got ' + _closedSessionKey(utc('2026-09-21T12:00:00')));
    const fri = { t: utc('2026-09-25T21:00:00'), key: _closedSessionKey(utc('2026-09-25T21:00:00')) };
    check('_barsFresh: fetched after Friday\'s close is still fresh on Saturday', _barsFresh(fri, utc('2026-09-26T16:00:00')) === true);
    check('_barsFresh: stale once Monday\'s session is open', _barsFresh(fri, utc('2026-09-28T14:00:00')) === false);
    const intraday = { t: utc('2026-09-22T14:00:00'), key: null };
    const midSession = { t: utc('2026-09-22T19:50:00'), key: null, bars: [] };
    check('_barsFresh: a mid-session fetch is stale the moment the session closes, not 30 minutes later',
      _barsFresh(midSession, utc('2026-09-22T19:58:00')) === true && _barsFresh(midSession, utc('2026-09-22T20:20:00')) === false);
    check('_barsFresh: no entry is never fresh', _barsFresh(null) === false);
    check('_barsFresh: intraday fetches still expire after 30 minutes',
      _barsFresh(intraday, utc('2026-09-22T14:10:00')) === true && _barsFresh(intraday, utc('2026-09-22T15:00:00')) === false);
    // During the session today's bar is half a day: its volume always reads as
    // "falling" and its range as "small", so cleanbase judges completed days only.
    const day = s => ({ t: utc(s) / 1000, o: 1, h: 1, l: 1, c: 1, v: 1 });
    const tueBars = [day('2026-09-21T13:30:00'), day('2026-09-22T13:30:00')];
    check('_completedBars: during the session, today\'s partial bar is dropped',
      _completedBars(tueBars, utc('2026-09-22T15:00:00')).length === 1);
    check('_completedBars: after the close, today\'s bar is complete and kept',
      _completedBars(tueBars, utc('2026-09-22T21:00:00')).length === 2);
    check('_completedBars: a feed that has no bar for today yet is left alone',
      _completedBars(tueBars.slice(0, 1), utc('2026-09-22T15:00:00')).length === 1);
    check('_closedSessionKey: the 15-minute finalization buffer after the bell counts as open',
      _closedSessionKey(utc('2026-09-22T20:10:00')) === null);
    // rAF never fires in a background tab (or the screener iframe while the
    // journal shows another tab) — measured 1.76s per yield live, x3 per scan.
    {
      const realRaf = window.requestAnimationFrame;
      window.requestAnimationFrame = () => 0;
      const t0 = performance.now();
      let settled = false;
      try { await Promise.race([_yieldToMain().then(() => { settled = true; }), new Promise(r => setTimeout(r, 500))]); }
      finally { window.requestAnimationFrame = realRaf; }
      check('_yieldToMain: still resolves when animation frames never fire (background tab)', settled, 'waited ' + Math.round(performance.now() - t0) + 'ms');
    }
    // Batch warm-up (2026-09-28, live): cleanbase's 6 concurrent source screens
    // sent 990 symbols for a ~500-name pool, and every later scan re-sent
    // symbols fetched seconds earlier.
    {
      const realFetch = window.fetch, sent = [];
      window.fetch = async (u, o) => {
        const b = JSON.parse(o.body); sent.push(...b.symbols);
        await new Promise(r => setTimeout(r, 20));
        return new Response(JSON.stringify({ results: b.symbols.map(s => ({ symbol: s.replace('.', '-'), bars: [{ t: 1, o: 1, h: 1, l: 1, c: 1, v: 1 }] })) }));
      };
      _valBars.set('ZWFRESH', { bars: [{ t: 1, c: 1 }], t: Date.now(), key: _closedSessionKey(Date.now()) });
      try { await Promise.all([_fetchBars1yWarm(['ZWA', 'ZWB', 'ZW.C', 'ZWFRESH']), _fetchBars1yWarm(['ZWB', 'ZWD'])]); }
      finally { window.fetch = realFetch; }
      check('batch warm: a symbol two screeners both need is fetched once', sent.filter(s => s === 'ZWB').length === 1, 'sent ' + sent);
      check('batch warm: a symbol already fresh locally is not re-fetched', !sent.includes('ZWFRESH'), 'sent ' + sent);
      check('batch warm: bars are cached under the ticker asked for, not the server-mapped one', !!_valBars.get('ZW.C'));
      check('batch warm: every needed symbol still gets fetched', ['ZWA', 'ZWB', 'ZW.C', 'ZWD'].every(s => sent.includes(s)), 'sent ' + sent);
    }
    await _barsStore.put('ZZTEST',{ bars: [{ t: 1, c: 1 }], t: Date.now(), key: 'k' });
    const back = await _barsStore.get('ZZTEST');
    check('_barsStore: bars survive a round trip through IndexedDB', back && back.bars[0].c === 1, 'got ' + JSON.stringify(back));
  }

  // ── the buy point (2026-09-28): _vcp computed it, but it only reached the
  // CSV export — never the table or the cards ──
  {
    check('pivot: shown as a default column', COL_DEFS.some(c => c.key === 'pivot' && c.defaultOn));
    check('pivot: no base measured → a dash, not a number', /—/.test(pivotHtml(null)) && /—/.test(pivotHtml({ pivot: null, distToPivot: null })));
    const near = pivotHtml({ pivot: 52.4, distToPivot: -1.5 });
    check('pivot: shows the price and the distance', /52\.40/.test(near) && /-1\.5%/.test(near), near);
    check('pivot: inside the entry window reads green', /var\(--green\)/.test(near), near);
    check('pivot: more than 2% past the pivot reads as extended (red)', /var\(--red\)/.test(pivotHtml({ pivot: 50, distToPivot: 3.1 })));
    const under = pivotHtml({ pivot: 341, distToPivot: -1, baseHigh: 408, distToBase: -17.3 });
    check('pivot: a pivot well under the base high also shows the base high', /שיא הבסיס \$408/.test(under) && /-17\.3%/.test(under), under);
    check('pivot: a pivot at the base high shows no second line', !/שיא הבסיס/.test(pivotHtml({ pivot: 100, distToPivot: -1, baseHigh: 101, distToBase: -2 })));
    {
      const v = _vcp(Array.from({ length: 120 }, (_, i) => ({ t: Date.UTC(2025, 0, 1) / 1000 + i * 86400, o: 1, c: 100 - (i % 10), h: (i === 70 ? 130 : 101) - (i % 10), l: 95 - (i % 10), v: 1000 })));
      check('_vcp: baseHigh is the highest high of the last 60 sessions', v?.baseHigh === 130 && Math.abs(v.distToBase - (91 / 130 - 1) * 100) < 1e-9, JSON.stringify(v && { b: v.baseHigh, d: v.distToBase }));
    }
    check('chart lines: a pivot at the base high draws one line', JSON.stringify(_pivotLines({ pivot: 100, baseHigh: 101 }).map(l => l.price)) === '[100]');
    check('chart lines: a pivot well under the base high draws both, base dashed', (() => { const l = _pivotLines({ pivot: 341, baseHigh: 408 }); return l.length === 2 && l[0].price === 341 && !l[0].base && l[1].price === 408 && l[1].base; })());
    check('chart lines: an oklch theme color is handed to the chart as rgb', /^rgb\(\d+,\d+,\d+\)$/.test(_rgbColor('oklch(64% 0.2 258)')) && _rgbColor('#ff0000') === 'rgb(255,0,0)', _rgbColor('oklch(64% 0.2 258)'));
    check('chart lines: no pivot, no line', _pivotLines(null).length === 0 && _pivotLines({ pivot: null }).length === 0);
    check('pivot: far below the pivot is neither green nor red', !/var\(--(green|red)\)/.test(pivotHtml({ pivot: 50, distToPivot: -8 })));
    check('pivot: sortable by distance', SORTS.pivot({ vcp: { distToPivot: -1 } }) > SORTS.pivot({ vcp: { distToPivot: -5 } }) && SORTS.pivot({}) === -1e9);
  }

  // ── screener performance (2026-09-28): each stock's close on the day it
  // first entered the screener against the close N sessions later ──
  {
    // one bar per calendar day at 12:00 ET, Sep 1..40 (2026), close = 100 + day
    const day = i => ({ t: Date.UTC(2026, 8, 1 + i, 16) / 1000, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1000 });
    const bars = Array.from({ length: 40 }, (_, i) => day(i));
    const f = _forwardReturns(bars, '2026-09-03');
    check('_forwardReturns: entry is the close on the day it entered', f && f.date === '2026-09-03', JSON.stringify(f));
    check('_forwardReturns: 5 sessions later', f && Math.abs(f[5].r - (107 / 102 - 1) * 100) < 1e-9, JSON.stringify(f));
    const late = _forwardReturns(bars, '2026-10-08');
    check('_forwardReturns: no 20-session history yet → null for that horizon only', late && late[20] === null && late[5] === null, JSON.stringify(late));
    const gap = bars.filter((b, i) => i !== 5);   // no bar on Sep 6 (a weekend, say)
    check('_forwardReturns: a scan on a day with no bar enters at the last close before it', _forwardReturns(gap, '2026-09-06')?.date === '2026-09-05');
    check('_forwardReturns: entered before any bar → null', _forwardReturns(bars, '2026-08-01') === null);

    const flat = Array.from({ length: 40 }, (_, i) => ({ ...day(i), c: 100 }));   // SPY flat
    const down = Array.from({ length: 40 }, (_, i) => ({ ...day(i), c: 200 - i }));
    const p = _screenerPerf([{ ticker: 'UP', first_seen: '2026-09-03' }, { ticker: 'DN', first_seen: '2026-09-03' }],
      t => t === 'UP' ? bars : down, bars);   // SPY rises exactly like UP
    check('_screenerPerf: counts entries per horizon', p[5].n === 2 && p[20].n === 2, JSON.stringify(p));
    check('_screenerPerf: share of entries that rose', p[5].win === 50, JSON.stringify(p[5]));
    const upR = (107 / 102 - 1) * 100, dnR = (193 / 198 - 1) * 100;
    check('_screenerPerf: average return', Math.abs(p[5].avg - (upR + dnR) / 2) < 1e-9, JSON.stringify(p[5]));
    check('_screenerPerf: return over SPY for the same sessions', Math.abs(p[5].excess - (p[5].avg - upR)) < 1e-9, JSON.stringify(p[5]));
    const pp = document.getElementById('perfPanel');
    check('perf panel: exactly one, visible, and still holds its body', document.querySelectorAll('#perfPanel').length === 1 && !!pp?.querySelector('#perfBody') && getComputedStyle(pp).display !== 'none');
    setScreener('vcp', true); setScreener('qulla', true);
    check('perf panel: switching screeners keeps it intact', !!document.querySelector('#perfPanel #perfBody') && !document.getElementById('perfPanel').open);
    check('_screenerPerf: a stock with no bars is skipped, not counted as zero', _screenerPerf([{ ticker: 'X', first_seen: '2026-09-03' }], () => null, flat)[5].n === 0);
  }

  // ── watchlist breakouts (2026-09-28): several logged misses say "it was on
  // the watchlist and I didn't notice" ──
  {
    const mk = (i, c, v = 1000) => ({ t: Date.UTC(2025, 0, 1) / 1000 + i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v });
    const base = Array.from({ length: 250 }, (_, i) => {
      const j = i - 200, c = i < 200 ? 100 + i * 0.4 : 179.6 * (1 - 0.08 * (1 - j / 50) * (1 + Math.sin(j / 2)) / 2);
      return mk(i, c);
    });
    const pv = Math.max(...base.slice(-60).map(b => b.h));
    const tail = (moves) => { let c = base.at(-1).c; return base.concat(moves.map(([m, v], k) => mk(250 + k, c = c * (1 + m), v))); };
    const through = (p) => p * 1.02 / (base.at(-1).c * 1.002) - 1;
    const brk = tail([[0.002, 900], [through(pv), 2000], [0.003, 1100]]);
    const b = _recentBreakout(brk);
    check('_recentBreakout: a close above the base high on heavy volume is found', b && b.date && Math.abs(b.pivot - Math.max(...brk.slice(-62, -2).map(x => x.h))) < 1e-9 && b.volX >= 1.4, JSON.stringify(b) + ' pv ' + pv);
    check('_recentBreakout: dated on the day it crossed, not a later day above it', b && b.date === _etDay.format(new Date(brk.at(-2).t * 1000)), JSON.stringify(b));
    const follow = tail([[0.002, 900], [through(pv), 2000], [0.003, 2100]]);
    check('_recentBreakout: a heavy day that merely stays above the pivot is not a new breakout', _recentBreakout(follow)?.date === _etDay.format(new Date(follow.at(-2).t * 1000)), JSON.stringify(_recentBreakout(follow)));
    const quietBrk = tail([[0.002, 900], [through(pv), 1000], [0.003, 1100]]);
    check('_recentBreakout: crossing on ordinary volume is not a breakout', _recentBreakout(quietBrk) === null, JSON.stringify(_recentBreakout(quietBrk)));
    const path = [...Array.from({ length: 200 }, (_, i) => 100 + i * 0.4),
      ...Array.from({ length: 30 }, (_, i) => 179.6 * (1 - 0.2 * (i + 1) / 30)),
      ...Array.from({ length: 10 }, (_, i) => 143.7 * (1 + 0.05 * (i + 1) / 10)),
      ...Array.from({ length: 10 }, (_, i) => 150.9 * (1 - 0.06 * (i + 1) / 10))];
    const dip = path.map((c, i) => mk(i, c));
    const swing = Math.max(...dip.slice(-20).map(b => b.h));
    const bounce = dip.concat([mk(250, swing * 1.02, 2500)]);
    check('_recentBreakout: clearing a lower swing high inside a correction is a bounce, not a breakout (ROG 22/09)',
      swing * 1.1 < Math.max(...dip.slice(-60).map(b => b.h)) && _recentBreakout(bounce) === null, JSON.stringify(_recentBreakout(bounce)));
    check('_recentBreakout: still under the pivot → none', _recentBreakout(tail([[0.002, 2000], [0.001, 2000]])) === null);
    check('_recentBreakout: too little history → none', _recentBreakout(base.slice(0, 40)) === null);
    const found = [{ t: 'AAA', date: '2026-09-24' }, { t: 'BBB', date: '2026-09-24' }, { t: 'CCC', date: '2026-09-24' }, { t: 'DDD', date: '2026-09-24' }];
    const left = _untradedBreakouts(found,
      [{ symbol: 'AAA', entry_date: '2026-09-23' }, { symbol: 'DDD', entry_date: '2026-08-01' }],
      [{ symbol: 'BBB', date: '2026-09-24' }]).map(b => b.t);
    check('breakouts: one you traded around the breakout is not offered', !left.includes('AAA'), left.join());
    check('breakouts: one already logged as missed is not offered again', !left.includes('BBB'), left.join());
    check('breakouts: an old trade in the same stock does not hide a new breakout', left.includes('DDD') && left.includes('CCC'), left.join());
  }

  // ── cleanbase is registered like every other screener ──
  {
    check('SCREENERS.cleanbase is registered', !!SCREENERS.cleanbase);
    check('SCREENER_DEFAULTS.cleanbase is registered', !!SCREENER_DEFAULTS.cleanbase);
    check('SCREENER_HEADS.cleanbase is registered', !!SCREENER_HEADS.cleanbase);
    setScreener('cleanbase', true);
    check('setScreener(cleanbase) switches panel class', document.getElementById('filterPanel').classList.contains('panel-cleanbase'));
    check('cleanbase shares the VCP fields (vcpContractions visible)', num('vcpContractions') === (SCREENER_DEFAULTS.cleanbase.vcpContractions ?? 3));
    setScreener('sepa', true);
  }

  // ── _wlCleanbaseVisible: the watchlist hides non-passing rows, but ONLY
  // while cleanbase is the active screener, and ONLY once a row has actually
  // been judged (unvalidated rows stay visible rather than flashing empty
  // while the background OHLC fetch is still in flight) ──
  {
    const passed = { ticker: 'AAA' }; // no _exactFail at all — not yet validated
    const failed = { ticker: 'BBB', _exactFail: true };
    const explicitPass = { ticker: 'CCC', _exactFail: false };
    setScreener('cleanbase', true);
    check('cleanbase active: an unvalidated row stays visible', _wlCleanbaseVisible(passed) === true);
    check('watchlist retains failed validation independently of cleanbase', _wlCleanbaseVisible(failed) === true);
    check('cleanbase active: a row that explicitly passed stays visible', _wlCleanbaseVisible(explicitPass) === true);
    setScreener('vcp', true);
    check('vcp active: a "failed" row is still shown — the hide rule is cleanbase-only', _wlCleanbaseVisible(failed) === true);
    // User (2026-09-27): "the watchlist says 10 but shows 2" — the tab count and
    // summary must say how many are hidden, not just the list size.
    const savedWl = new Set(watchlist), savedTT = ttUniverse, savedMode = mode;
    try {
      watchlist.clear(); ['AAA', 'BBB', 'CCC'].forEach(t => watchlist.add(t));
      ttUniverse = { AAA: { ticker: 'AAA', _exactFail: false }, BBB: { ticker: 'BBB', _exactFail: true }, CCC: { ticker: 'CCC', _exactFail: true } };
      setScreener('cleanbase', true);
      check('watchlist never hides saved members by screener', _wlCleanbaseHidden() === 0, 'got ' + _wlCleanbaseHidden());
      render();
      check('watchlist tab count shows all saved members', $('wlCount').textContent === '(3)', 'got ' + $('wlCount').textContent);
      mode = 'watch'; syncStatBar();
      check('watchlist summary includes all saved members',
        /3<\/b> במעקב/.test($('statBar').innerHTML), 'got ' + $('statBar').innerHTML);
      mode = savedMode;
      setScreener('vcp', true); render();
      check('other screeners: the tab count stays the plain list size', $('wlCount').textContent === '(3)', 'got ' + $('wlCount').textContent);
    } finally {
      mode = savedMode; watchlist.clear(); savedWl.forEach(t => watchlist.add(t)); ttUniverse = savedTT;
    }
    setScreener('sepa', true);
  }

  // ── _rsLine ──
  {
    const bar = (t, c) => ({ t, o: c, h: c, l: c, c, v: 1000 });
    const flatBench = Array.from({ length: 80 }, (_, i) => bar(i * 86400, 100));
    // Stock outperforming a flat benchmark → RS line at its high.
    const strong = Array.from({ length: 80 }, (_, i) => bar(i * 86400, 100 + i));
    const s = _rsLine(strong, flatBench);
    check('_rsLine: outperformer → RS line at new high', s && s.atHigh === true, 'got ' + JSON.stringify(s));
    check('_rsLine: at high → pctFromHigh ~0', s && Math.abs(s.pctFromHigh) < 0.2, 'got ' + JSON.stringify(s));

    // Rolled over near the end → RS line off its high.
    const fading = Array.from({ length: 80 }, (_, i) => bar(i * 86400, i < 60 ? 100 + i : 160 - (i - 60) * 2));
    const f = _rsLine(fading, flatBench);
    check('_rsLine: faded vs benchmark → not at high', f && f.atHigh === false, 'got ' + JSON.stringify(f));
    check('_rsLine: faded → negative pctFromHigh', f && f.pctFromHigh < -5, 'got ' + JSON.stringify(f));

    // Benchmark rising faster than the stock → underperformance.
    const benchFast = Array.from({ length: 80 }, (_, i) => bar(i * 86400, 100 + i * 3));
    const u = _rsLine(strong, benchFast);
    check('_rsLine: benchmark outruns stock → not at high', u && u.atHigh === false, 'got ' + JSON.stringify(u));

    check('_rsLine: too little overlap → null', _rsLine(strong.slice(0, 10), flatBench) === null);
    check('_rsLine: no benchmark → null', _rsLine(strong, null) === null);
    // Misaligned timestamps must drop points, not silently shift the series.
    const shifted = Array.from({ length: 80 }, (_, i) => bar(i * 86400 + 1, 100));
    check('_rsLine: non-overlapping timestamps → null', _rsLine(strong, shifted) === null);
  }

  // ── Regressions fixed 2026-08-15. Each of these reached production. ──

  // skipFund builds the watchlist's "passes the Trend Template" reference set.
  // A price floor is not a Trend Template criterion, but priceMin stayed live
  // under skipFund, so the verdict changed with whichever screener was last
  // scanned (priceMin is 10 on sepa, 5 on qulla, 3 on finviz, 0 on growth).
  {
    setScreener('sepa', true);
    const base = { close: 6, SMA50: 5.5, SMA150: 5, SMA200: 4.5, price_52_week_high: 7, price_52_week_low: 3,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e7, volume: 1e7, 'Perf.Y': 50, 'Perf.3M': 20, 'Perf.6M': 30,
      earnings_release_next_date: 0, sector: 'Technology Services', description: 'x', exchange: 'NASDAQ' };
    const uni = [mkStock('T:CHEAP', { ...base, name: 'CHEAP' })];
    const rsMap = { 'T:CHEAP': 85 };
    setFieldValue($('priceMin'), 10);           // a $6 stock is below the floor
    const out = tickers(applyFilters(uni, rsMap, { skipFund: true }));
    check('skipFund: priceMin must not gate the Trend Template set', eqSet(out, ['CHEAP']),
      'a $6 stock passing all 8 criteria was dropped by a $10 price floor; got ' + JSON.stringify(out));
    setScreener('sepa', true); // restore priceMin
  }

  // SORTS.mc returned undefined for rows with no market cap (they survive the
  // filter whenever mcMin is 0). undefined compares 0 against everything, which
  // makes the comparator non-transitive and jumbles the WHOLE list.
  {
    const f = SORTS.mc;
    check('SORTS.mc: missing market cap sorts last, not everywhere',
      typeof f({}) === 'number' && f({}) < f({ mc: 1 }),
      'got ' + JSON.stringify(f({})));
  }

  // Volatility.D is one session's high/low range and runs about half the true
  // ADR; it also sits near zero for the whole universe early in a session. The
  // ADR column, the sort, the score and the journal stop-loss all read it.
  {
    const r = { close: 100, ADR: 4 };
    const row = mkStock('T:ADR', { close: 100, ADR: 4, SMA50: 90, SMA150: 85, SMA200: 80,
      price_52_week_high: 105, price_52_week_low: 50, market_cap_basic: 5e9,
      average_volume_10d_calc: 1e7, volume: 1e7, 'Perf.Y': 50, 'Perf.3M': 20, 'Perf.6M': 30,
      'Volatility.D': 2, earnings_release_next_date: 0, sector: 'Technology Services',
      description: 'x', exchange: 'NASDAQ', name: 'ADRT' });
    setScreener('sepa', true);
    ['useFund', 'requireProfit', 'requireEpsAccel', 'requireRevAccel', 'requireMarginTrend']
      .forEach(id => { if ($(id)) $(id).checked = false; });
    const out = applyFilters([row], { 'T:ADR': 85 });
    check('adrPct: derived from the real ADR column, not Volatility.D',
      out.length === 1 && Math.abs(out[0].adrPct - 4) < 1e-9,
      'ADR $4 on a $100 stock is 4%, Volatility.D would say 2%; got ' + JSON.stringify(out[0] && out[0].adrPct));
  }

  // Ranking on the raw array index gave tied stocks adjacent ratings, so two
  // identical performers could straddle a threshold (69 vs 70) purely on the
  // universe's incoming market-cap sort order.
  {
    const uni = [
      mkStock('t:LOW',  { 'Perf.3M': 0,  'Perf.6M': 0,  'Perf.Y': 0 }),
      mkStock('t:TIE1', { 'Perf.3M': 10, 'Perf.6M': 10, 'Perf.Y': 10 }),
      mkStock('t:TIE2', { 'Perf.3M': 10, 'Perf.6M': 10, 'Perf.Y': 10 }),
      mkStock('t:TIE3', { 'Perf.3M': 10, 'Perf.6M': 10, 'Perf.Y': 10 }),
      mkStock('t:HIGH', { 'Perf.3M': 20, 'Perf.6M': 20, 'Perf.Y': 20 }),
    ];
    const m = computeRS(uni);
    check('computeRS: equal performance → equal RS rating',
      m['t:TIE1'] === m['t:TIE2'] && m['t:TIE2'] === m['t:TIE3'], JSON.stringify(m));
    check('computeRS: ties still rank between the weaker and stronger names',
      m['t:LOW'] < m['t:TIE1'] && m['t:TIE1'] < m['t:HIGH'], JSON.stringify(m));
  }

  // The saved-prefs version was hardcoded to 2 on every write, so each load
  // re-ran every migration's "only touch the old default" guard forever.
  check('FILTERS_VERSION matches the highest migration', typeof FILTERS_VERSION === 'number' && FILTERS_VERSION >= 5,
    'got ' + (typeof FILTERS_VERSION === 'undefined' ? 'undefined' : FILTERS_VERSION));

  // The nightly Edge Function (supabase/functions/daily-scan) reimplements the
  // SEPA gates and had silently drifted from these. Pin the client side so a
  // change here is visible when diffing the two.
  {
    setScreener('sepa', true);
    const vals = { epsMin: num('epsMin'), revMin: num('revMin'), roeMin: num('roeMin'),
                   epsFwdMin: num('epsFwdMin'), fromLow: num('fromLow'), fromHigh: num('fromHigh'), rsMin: num('rsMin') };
    check('SEPA defaults match the nightly job (update daily-scan together)',
      vals.epsMin === 50 && vals.revMin === 20 && vals.roeMin === 17 && vals.epsFwdMin === 25
        && vals.fromLow === 30 && vals.fromHigh === 25 && vals.rsMin === 70,
      'got ' + JSON.stringify(vals));
  }

  // The nightly job also reimplements calcScore, and *that* half was never
  // pinned — it stayed on 40/25/20/15 with a clamp(eps,0,300) floor long after
  // the client moved to 35/25/15/15 + Perf.Y and to epsScore. Isolating each
  // term makes any weight change here fail until daily-scan is changed too.
  {
    setScreener('sepa', true);
    // eps:null, not -100: null is "nothing reported", which scores zero points
    // AND takes no epsPenalty, so each term below is isolated cleanly.
    const z = { rs: 0, eps: null, rev: 0, fromHighPct: -25, perfY: 0 };
    check('SEPA score: nothing scores 0', calcScore(z) === 0, 'got ' + calcScore(z));
    check('SEPA score: RS is worth 35', calcScore({ ...z, rs: 99 }) === 35, 'got ' + calcScore({ ...z, rs: 99 }));
    check('SEPA score: EPS YoY is worth 25', calcScore({ ...z, eps: 300 }) === 25, 'got ' + calcScore({ ...z, eps: 300 }));
    check('SEPA score: revenue YoY is worth 15', calcScore({ ...z, rev: 200 }) === 15, 'got ' + calcScore({ ...z, rev: 200 }));
    check('SEPA score: distance from high is worth 15', calcScore({ ...z, fromHighPct: 0 }) === 15, 'got ' + calcScore({ ...z, fromHighPct: 0 }));
    check('SEPA score: yearly performance is worth 10', calcScore({ ...z, perfY: 300 }) === 10, 'got ' + calcScore({ ...z, perfY: 300 }));
    // Flat 0% growth and wiped-out earnings used to score identically; epsScore
    // floors true zero at -100%, so a collapsing company must score strictly
    // lower than a stagnant one.
    check('SEPA score: collapsing EPS scores below flat EPS',
      calcScore({ ...z, eps: -80 }) < calcScore({ ...z, eps: 0 }),
      calcScore({ ...z, eps: -80 }) + ' vs ' + calcScore({ ...z, eps: 0 }));
  }

  // The fundamental screener was the one calcScore branch the ranking fix never
  // reached: it scored on epsQoq/revQoq alone, so a single good sequential
  // quarter outranked everything. Live proof was BATRA (RS 62, year +23%, EPS
  // YoY -140%) placing first and MU (RS 98, +726%, +1372%) third.
  {
    const q = { epsQoq: 20, revQoq: 30 };
    const junk = { ...q, rs: 62, perfY: 23, eps: -140 };
    const real = { ...q, rs: 98, perfY: 726, eps: 1372 };
    check('growth score: same QoQ, stronger stock and YoY wins',
      calcScore(real, 'growth') > calcScore(junk, 'growth'),
      calcScore(real, 'growth') + ' vs ' + calcScore(junk, 'growth'));
    // Each term pinned on its own, so dropping any one of them is visible.
    const gz = { epsQoq: 0, revQoq: 0, rs: 0, perfY: 0, eps: null };
    const g = o => calcScore({ ...gz, ...o }, 'growth');
    check('growth score: QoQ still carries the most weight', g({ epsQoq: 100, revQoq: 150 }) === 55, 'got ' + g({ epsQoq: 100, revQoq: 150 }));
    check('growth score: EPS QoQ is worth 30', g({ epsQoq: 100 }) === 30, 'got ' + g({ epsQoq: 100 }));
    check('growth score: revenue QoQ is worth 25', g({ revQoq: 150 }) === 25, 'got ' + g({ revQoq: 150 }));
    check('growth score: RS is worth 15', g({ rs: 99 }) === 15, 'got ' + g({ rs: 99 }));
    check('growth score: yearly performance is worth 15', g({ perfY: 300 }) === 15, 'got ' + g({ perfY: 300 }));
    check('growth score: EPS YoY is worth 15', g({ eps: 300 }) === 15, 'got ' + g({ eps: 300 }));
  }

  // Qullamaggie screens the market's biggest gainers, not any stock that moved.
  {
    setScreener('qulla', true);
    const m = { move3Min: num('move3Min'), move6Min: num('move6Min'), adrMin: num('adrMin') };
    check('Qullamaggie defaults require a real prior move',
      m.move3Min === 20 && m.move6Min === 30 && m.adrMin === 4, 'got ' + JSON.stringify(m));
  }

  // Criterion #3 (SMA200 rising). validateExact runs the real slope check via
  // _ma200Rising when bars are reachable; applyFilters keeps the Perf.6M proxy
  // only for the no-Supabase / skipFund paths. The test page has no anon key,
  // so HAS_SUPABASE is false here and this exercises exactly that fallback —
  // the branch that must not silently drop the criterion.
  {
    setScreener('sepa', true);
    ['useFund', 'requireProfit', 'requireEpsAccel', 'requireRevAccel', 'requireMarginTrend', 'requireVCP']
      .forEach(id => { if ($(id)) $(id).checked = false; });
    const base = { close: 100, SMA50: 95, SMA150: 90, SMA200: 85, price_52_week_high: 115, price_52_week_low: 60,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, 'Perf.Y': 50, 'Perf.3M': 20,
      earnings_release_next_date: 0, sector: 'Technology Services', description: 'x', exchange: 'NASDAQ' };
    const uni = [
      mkStock('m:RISING', { ...base, name: 'RISING', 'Perf.6M': 30 }),
      mkStock('m:FALLING', { ...base, name: 'FALLING', 'Perf.6M': -6 }),
    ];
    const out = tickers(applyFilters(uni, { 'm:RISING': 85, 'm:FALLING': 85 }));
    check('criterion #3 falls back to Perf.6M when no bars are reachable',
      eqSet(out, ['RISING']), 'got ' + JSON.stringify(out));
  }

  // A zero-weight EPS term does not punish collapsing earnings, it only stops
  // rewarding them — TWST held 5th place on the breakout screener with EPS YoY
  // -268% because the non-EPS terms alone reach 80 of 100 there.
  {
    check('epsPenalty: healthy growth is untouched', epsPenalty(300) === 1 && epsPenalty(0) === 1);
    check('epsPenalty: no reported EPS is unknown, not bad', epsPenalty(null) === 1 && epsPenalty(undefined) === 1);
    check('epsPenalty: wiped-out earnings scale the score down', epsPenalty(-100) === 0.65, 'got ' + epsPenalty(-100));
    check('epsPenalty: floors, so -268% is not worse than -100%', epsPenalty(-268) === 0.65, 'got ' + epsPenalty(-268));
    check('epsPenalty: monotonic between', epsPenalty(-10) > epsPenalty(-50) && epsPenalty(-50) > epsPenalty(-90));
    // The whole point: the penalty must outrank a strong technical profile.
    const strongTech = { rs: 99, fromHighPct: 0, perf3: 150, perf6: 150, perfY: 300, rev: 0 };
    // Was pinned on the breakout screener until it was removed; 'power' is the
    // same score branch, so the coverage moves rather than disappearing.
    check('power: collapsing EPS demotes a technically perfect name',
      calcScore({ ...strongTech, eps: -268 }, 'power') < calcScore({ ...strongTech, eps: null }, 'power'),
      calcScore({ ...strongTech, eps: -268 }, 'power') + ' vs ' + calcScore({ ...strongTech, eps: null }, 'power'));
    check('the removed breakout screener is gone from the registry',
      SCREENERS.momentum === undefined && SCREENER_DEFAULTS.momentum === undefined
      && !document.querySelector('[data-screener="momentum"]'));
    // Anyone whose last session ended on the removed screener has that key in
    // localStorage. Without the fallback setScreener early-returns and the
    // panel boots with no panel-* class at all — every screener's fields
    // visible at once.
    check('a stored screener key that no longer exists falls back to sepa',
      _validScreener('momentum') === 'sepa' && _validScreener('') === 'sepa'
      && _validScreener('qulla') === 'qulla' && _validScreener('vcp') === 'vcp');
    // Commodities have no issuer, so scaling them all by one factor would just
    // relabel a constant as a signal.
    check('commodities are exempt from the EPS penalty',
      calcScore({ rs: 99, fromHighPct: 0, perf3: 150, perf6: 0, perfY: 300, eps: -268 }, 'commodities')
        === calcScore({ rs: 99, fromHighPct: 0, perf3: 150, perf6: 0, perfY: 300, eps: null }, 'commodities'));
  }

  // validateExact needs Supabase and a fetch per candidate, so its gates had no
  // coverage at all. _sepaExactFail is the same decision as a pure function.
  {
    const rising = mk(Array.from({ length: 252 }, (_, i) => 100 + i * 0.4));
    const falling = mk(Array.from({ length: 252 }, (_, i) => i < 212 ? 100 + i * 0.4 : 100 + 212 * 0.4 - (i - 212) * 3));
    const short = mk(Array.from({ length: 100 }, (_, i) => 100 + i));
    const okVcp = { contractions: 3, tighteningOK: true };
    check('exact: rising SMA200 passes', _sepaExactFail({ perf6: 30 }, rising) === false);
    check('exact: falling SMA200 fails', _sepaExactFail({ perf6: 30 }, falling) === true);
    check('exact: too little history falls back to Perf.6M',
      _sepaExactFail({ perf6: 30 }, short) === false && _sepaExactFail({ perf6: -6 }, short) === true);
    check('exact: no bars at all still falls back to Perf.6M',
      _sepaExactFail({ perf6: 30 }, null) === false && _sepaExactFail({ perf6: -6 }, null) === true);
    check('exact: VCP gate is off unless asked for',
      _sepaExactFail({ perf6: 30 }, rising) === false
      && _sepaExactFail({ perf6: 30 }, rising, { reqVcp: true }) === true
      && _sepaExactFail({ perf6: 30, vcp: okVcp }, rising, { reqVcp: true }) === false);
    check('exact: VCP gate needs 2+ contractions AND tightening',
      _sepaExactFail({ perf6: 30, vcp: { contractions: 1, tighteningOK: true } }, rising, { reqVcp: true }) === true
      && _sepaExactFail({ perf6: 30, vcp: { contractions: 3, tighteningOK: false } }, rising, { reqVcp: true }) === true);
    check('exact: RS-line gate is off unless asked for',
      _sepaExactFail({ perf6: 30 }, rising, { reqRsLine: true }) === true
      && _sepaExactFail({ perf6: 30, rsLine: { atHigh: true } }, rising, { reqRsLine: true }) === false
      && _sepaExactFail({ perf6: 30, rsLine: { atHigh: false } }, rising, { reqRsLine: true }) === true);
  }

  // ── VCP screener ──
  // _vcp is the shared base detector (it also feeds the SEPA toggle and the VCP
  // column); _vcpExactFail is the screener's own gate on top of it, and unlike
  // the toggle it is mandatory — every assertion here is about a row being
  // DROPPED, which is the direction a regression would silently reverse.
  {
    // Three pullbacks, each shallower than the last, on falling volume, ending
    // just under the pivot: the textbook pattern.
    const base = (depths, tail) => {
      const b = [];
      let px = 60;
      for (let i = 0; i < 200; i++) b.push({ t: i * 86400, o: px, h: px * 1.005, l: px * 0.995, c: px, v: 3000, _px: px = px + 0.2 });
      // px is now ~100 and the SMA200 is rising. Lay the base on top of it.
      let hi = px;
      depths.forEach((d, k) => {
        const lo = hi * (1 - d / 100);
        for (let i = 0; i < 6; i++) b.push({ t: (200 + k * 12 + i) * 86400, o: hi, h: hi, l: hi - (hi - lo) * (i / 5), c: hi - (hi - lo) * (i / 5), v: 3000 - k * 700 });
        for (let i = 0; i < 6; i++) b.push({ t: (200 + k * 12 + 6 + i) * 86400, o: lo, h: lo + (hi - lo) * (i / 5), l: lo, c: lo + (hi - lo) * (i / 5), v: 3000 - k * 700 });
      });
      const last = b[b.length - 1];
      b.push({ t: last.t + 86400, o: last.c, h: hi * tail, l: hi * tail * 0.99, c: hi * tail, v: 900 });
      return b;
    };
    const rising = base([12, 8, 4], 0.985);
    const vGood = _vcp(rising);
    check('_vcp: tightening base is detected', vGood && vGood.contractions >= 2 && vGood.tighteningOK === true,
      JSON.stringify(vGood));
    // The VCP screener's tightening rule reads the whole sequence, so _vcp has
    // to keep handing it out — tighteningOK alone is only the last two legs.
    check('_vcp: exposes every leg depth, not just the last two',
      Array.isArray(vGood.depths) && vGood.depths.length === vGood.contractions
      && Math.abs(vGood.depths[vGood.depths.length - 1] - vGood.lastDepth) < 0.01,
      JSON.stringify(vGood.depths));

    const row = b => ({ perf6: 30, vcp: _vcp(b) });
    check('vcp: a tightening base just under the pivot passes',
      _vcpExactFail(row(rising), rising, { minC: 2, maxDepth: 12, maxBelow: 10, reqDryUp: false }) === false,
      JSON.stringify(_vcp(rising)));
    // Widening instead of contracting — the single thing the pattern is named for.
    const widening = base([4, 8, 12], 0.985);
    check('vcp: a WIDENING base is dropped',
      _vcpExactFail(row(widening), widening, { minC: 2, maxDepth: 20, maxBelow: 10, reqDryUp: false }) === true);
    // Already broken out and extended — Minervini enters AT the pivot.
    const extended = base([12, 8, 4], 1.08);
    check('vcp: price already extended above the pivot is dropped',
      _vcpExactFail(row(extended), extended, { minC: 2, maxDepth: 12, maxBelow: 10, reqDryUp: false }) === true,
      JSON.stringify(_vcp(extended).distToPivot));
    // Sitting at the low of the last contraction rather than at its top — a
    // valid, still-tightening base that is simply not actionable yet. Driven
    // off a synthetic _vcp result on purpose: a fixture deep enough to move
    // distToPivot also makes the last leg the DEEPEST one, which trips
    // tighteningOK first and would leave the pivot gate never exercised.
    const deepInBase = { contractions: 3, lastDepth: 12, tighteningOK: true, volDryUp: true, pivot: 100, distToPivot: -12 };
    check('vcp: still far below the pivot is dropped',
      _vcpExactFail({ perf6: 30, vcp: deepInBase }, rising, { minC: 2, maxDepth: 12, maxBelow: 10, reqDryUp: false }) === true);
    check('vcp: the pivot distance is a configurable field, not a constant',
      _vcpExactFail({ perf6: 30, vcp: deepInBase }, rising, { minC: 2, maxDepth: 12, maxBelow: 25, reqDryUp: false }) === false);
    // Last contraction still 12% deep — a base, but not a tight one.
    const loose = base([25, 18, 12], 0.985);
    check('vcp: last contraction deeper than the max is dropped',
      _vcpExactFail(row(loose), loose, { minC: 2, maxDepth: 8, maxBelow: 10, reqDryUp: false }) === true);
    // Synthetic depths so the count and the sequence can be varied one at a
    // time — the OHLC fixture's own leg count includes noise legs that are not
    // monotonic, which is exactly the case the sequence rule below exists for.
    const withDepths = ds => ({ perf6: 30, vcp: { contractions: ds.length, depths: ds, lastDepth: ds[ds.length - 1], tighteningOK: ds[ds.length - 1] < ds[ds.length - 2], volDryUp: true, pivot: 100, distToPivot: -2 } });
    const g = { maxDepth: 12, maxBelow: 10, reqDryUp: false };
    check('vcp: the minimum contraction count is honoured at the boundary',
      _vcpExactFail(withDepths([12, 8, 4]), rising, { ...g, minC: 3 }) === false
      && _vcpExactFail(withDepths([12, 8, 4]), rising, { ...g, minC: 4 }) === true);
    // The newest leg has to be the shallowest of the whole required window.
    // tighteningOK alone compares only the last two, so ten noisy legs pass it
    // whenever the final pair happens to shrink.
    check('vcp: tightening is measured across the whole required window',
      _vcpExactFail(withDepths([4, 12, 9, 6]), rising, { ...g, minC: 3 }) === false
      && _vcpExactFail(withDepths([4, 12, 9, 6]), rising, { ...g, minC: 4 }) === true);
    check('vcp: a flat (non-shrinking) leg is not a contraction',
      _vcpExactFail(withDepths([10, 6, 6]), rising, { ...g, minC: 3 }) === true);
    // MLAB 2026-12-16: 8.51/9.67/7.24 is tightening; only the order of the two
    // older legs is off.
    check('vcp: the older legs may be out of order as long as the newest is the shallowest',
      _vcpExactFail(withDepths([8.51, 9.67, 7.24]), rising, { ...g, minC: 3 }) === false
      && _vcpExactFail(withDepths([7, 9.67, 7.24]), rising, { ...g, minC: 3 }) === true
      && _vcpExactFail(withDepths([7.24, 9.67, 7.24]), rising, { ...g, minC: 3 }) === true);
    check('vcp: strictLegs still requires every leg to shrink',
      _vcpExactFail(withDepths([8.51, 9.67, 7.24]), rising, { ...g, minC: 3, strictLegs: true }) === true
      && _vcpExactFail(withDepths([12, 8, 4]), rising, { ...g, minC: 3, strictLegs: true }) === false);
    // Rows restored from an older results cache predate the depths array.
    check('vcp: falls back to tighteningOK when depths are absent',
      _vcpExactFail({ perf6: 30, vcp: { contractions: 3, lastDepth: 4, tighteningOK: true, volDryUp: true, pivot: 100, distToPivot: -2 } }, rising, { ...g, minC: 3 }) === false
      && _vcpExactFail({ perf6: 30, vcp: { contractions: 3, lastDepth: 4, tighteningOK: false, volDryUp: true, pivot: 100, distToPivot: -2 } }, rising, { ...g, minC: 3 }) === true);
    // No bars = the base was never measured. This screener has nothing to fall
    // back on, so it must drop the row rather than pass it through unchecked.
    check('vcp: no OHLC bars drops the row (no Perf.6M fallback)',
      _vcpExactFail({ perf6: 300 }, null) === true);
    const falling = mk(Array.from({ length: 252 }, (_, i) => i < 212 ? 100 + i * 0.4 : 100 + 212 * 0.4 - (i - 212) * 3));
    check('vcp: a falling SMA200 drops the row',
      _vcpExactFail({ perf6: 30, vcp: _vcp(rising) }, falling) === true);
    // volDryUp is null when volume is unknown; the toggle must not pass that off
    // as a confirmed dry-up.
    // Clean synthetic legs on purpose: the OHLC fixture's own tail is not
    // monotonic under the default 3-leg window, so reusing it here would fail
    // on the sequence rule and never reach the dry-up branch at all.
    const dryBase = { contractions: 3, depths: [12, 8, 4], lastDepth: 4, tighteningOK: true, pivot: 100, distToPivot: -2 };
    check('vcp: the dry-up toggle requires a definite yes',
      _vcpExactFail({ perf6: 30, vcp: { ...dryBase, volDryUp: null } }, rising, { reqDryUp: true }) === true
      && _vcpExactFail({ perf6: 30, vcp: { ...dryBase, volDryUp: false } }, rising, { reqDryUp: true }) === true
      && _vcpExactFail({ perf6: 30, vcp: { ...dryBase, volDryUp: true } }, rising, { reqDryUp: true }) === false);
    // The shipped default is 3 legs, not 2 — measured live, 2 returns 129 names
    // whose sequences are mostly noise (NTRA: 9.17, 9.34, 9.15, 6.45) against
    // 45 clean ones at 3.
    check('vcp: the default contraction window is 3 legs',
      _vcpExactFail({ perf6: 30, vcp: { ...dryBase, depths: [9, 3, 8, 4], contractions: 4, volDryUp: true } }, rising) === true
      && _vcpExactFail({ perf6: 30, vcp: { ...dryBase, depths: [9, 3, 8, 4], contractions: 4, volDryUp: true } }, rising, { minC: 2 }) === false
      && _vcpExactFail({ perf6: 30, vcp: { ...dryBase, volDryUp: true } }, rising) === false);

    setScreener('vcp', true);
    check('vcp screener is registered with its own defaults',
      activeScreener === 'vcp' && num('vcpContractions') === 3 && num('vcpDepthMax') === 12 && num('pivotBelow') === 10,
      activeScreener + '/' + num('vcpContractions') + '/' + num('vcpDepthMax') + '/' + num('pivotBelow'));
    // The score is what orders the results, and every term of it reads r.vcp.
    // Scoring before validateExact annotates the row is the bug this pins.
    const mkRow = v => ({ rs: 80, eps: 20, vcp: v });
    // Pinned one term at a time, across its full range. A combined
    // "tighter AND nearer ranks higher" comparison passes with either term
    // zeroed out — verified by mutation, it survived both.
    const vAt = (d, p) => mkRow({ contractions: 3, lastDepth: d, distToPivot: p, volDryUp: true });
    check('vcp score: base tightness is worth 25',
      calcScore(vAt(0, -1), 'vcp') - calcScore(vAt(15, -1), 'vcp') === 25,
      calcScore(vAt(0, -1), 'vcp') + ' vs ' + calcScore(vAt(15, -1), 'vcp'));
    // 25 -> 20 when revenue growth (r.rev) was folded in alongside RS — it was
    // fetched for every screener already but scored in none but SEPA/qulla.
    check('vcp score: proximity to the pivot is worth 20',
      calcScore(vAt(4, 0), 'vcp') - calcScore(vAt(4, -10), 'vcp') === 20,
      calcScore(vAt(4, 0), 'vcp') + ' vs ' + calcScore(vAt(4, -10), 'vcp'));
    check('vcp score: a confirmed volume dry-up is worth points',
      calcScore(mkRow({ contractions: 3, lastDepth: 4, distToPivot: -1, volDryUp: true }), 'vcp')
        > calcScore(mkRow({ contractions: 3, lastDepth: 4, distToPivot: -1, volDryUp: false }), 'vcp'));
    check('vcp score: an unannotated row does not outrank a real base',
      calcScore(mkRow(null), 'vcp')
        < calcScore(mkRow({ contractions: 3, lastDepth: 4, distToPivot: -1, volDryUp: true }), 'vcp'));
  }

  // ── data-integrity gates (audited against Nasdaq's official history) ──
  {
    const steady = mk(Array.from({ length: 200 }, (_, i) => 50 + i * 0.2));
    check('_barsSane: a normal series passes', _barsSane(steady) === true);
    // A real split in an unadjusted feed, or a 40% news gap: ONE jump, never
    // reverting. Must be kept — AMD gapped 23.7% in this universe legitimately.
    const oneJump = mk([...Array.from({ length: 100 }, (_, i) => 100 + i * 0.1),
                        ...Array.from({ length: 100 }, (_, i) => 55 + i * 0.05)]);
    check('_barsSane: a single one-way jump is kept (real split / news gap)',
      _barsSane(oneJump) === true);
    // The real MNST shape: Yahoo returned these exact closes while Nasdaq's
    // official history showed 46.78 / 48.87 / 46.775 on the doubled days.
    const mnst = mk([97.50, 47.72, 47.23, 47.83, 93.56, 93.49, 95.33, 97.74, 97.23, 97.65, 48.19, 93.55, 94.18]);
    check('_barsSane: a series that flips price scale is rejected',
      _barsSane(mnst) === false);
    check('_barsSane: too little history is not judged', _barsSane([{ c: 1 }]) === true);

    // Qullamaggie's prior-move gates, the ones the coarse pass gets wrong.
    // 130 bars so the 6M window (127) is measurable, 3M (64) too.
    // n=130, so the 6M lookback lands on index 3 (n-127) and the 3M one on
    // index 66 (n-64). Those two indices carry the anchor prices; getting the
    // boundaries off by one silently tests nothing.
    const move = (pct6, pct3) => {
      const n6 = 130, final = 100 * (1 + pct6 / 100), mid = final / (1 + pct3 / 100);
      const out = [];
      for (let i = 0; i < n6; i++) {
        const px = i <= 3 ? 100 : i <= 66 ? mid : final;
        out.push({ t: i * 86400, o: px, h: px * 1.02, l: px * 0.98, c: px, v: 1000 });
      }
      return out;
    };
    // ADR ~4%, sitting on its EMAs, flat week — so only the move gates decide.
    const g = (b, m3, m6) => _qullaExactOK(b, 0, 100, 100, m3, m6);
    // Each case clears the gate it is not testing, so a failure names the one
    // criterion that actually broke.
    check('qulla: a 6-month move below the threshold now fails',
      g(move(20, 25), 20, 30) === false, 'CRCT-shaped: real +20.5% against a 30% gate');
    check('qulla: a 6-month move above the threshold passes',
      g(move(45, 25), 20, 30) === true);
    check('qulla: the 3-month move is checked too',
      g(move(60, 5), 20, 30) === false && g(move(60, 25), 20, 30) === true);
    check('qulla: the move gates are skipped when they are switched off',
      g(move(2, 1), 0, 0) === true);
    // Same rule the rest of _qullaExactOK follows: not enough history is
    // unknown, not failing.
    const shortHist = move(2, 1).slice(-40);
    check('qulla: too little history does not fail the 6M gate',
      _qullaExactOK(shortHist, 0, 100, 100, 0, 30) === true);

    // "Surfing the ema" means hugging it from ABOVE — a name trading just
    // below its 10/20ema is breaking down, not riding an uptrend. A flat
    // 100 history gives ema(10)/ema(20) ≈ 100 by the last bar; a final
    // close 2% below/above it, with a 3% max distance, used to pass
    // identically either way under Math.abs().
    const flatThenClose = finalPct => {
      const out = [];
      for (let i = 0; i < 129; i++) out.push({ t: i * 86400, o: 100, h: 102, l: 98, c: 100, v: 1000 });
      const px = 100 * (1 + finalPct / 100);
      out.push({ t: 129 * 86400, o: px, h: px * 1.02, l: px * 0.98, c: px, v: 1000 });
      return out;
    };
    check('qulla: a name trading below its ema now fails the surf gate',
      _qullaExactOK(flatThenClose(-2), 0, 3, 100, 0, 0) === false,
      'was passing identically to a name above its ema before the directional fix');
    check('qulla: a name trading above its ema still passes the surf gate',
      _qullaExactOK(flatThenClose(2), 0, 3, 100, 0, 0) === true);

    // ADR is a range measure, so a today bar still mid-session (near-zero
    // range so far) drags the 20-day average down — the coarse pass already
    // guards against this via TradingView's own lag, but the exact ADR gate
    // read the raw bars directly and had no such guard.
    const utcQ = s => Date.parse(s + 'Z');
    const qFlatBars = Array.from({ length: 29 }, (_, i) => ({ t: i * 86400, o: 100, h: 105, l: 95, c: 100, v: 1000 }));
    const qSpike = { t: Math.floor(utcQ('2026-09-22T13:30:00') / 1000), o: 100, h: 100.001, l: 99.999, c: 100, v: 1000 };
    const qWithToday = qFlatBars.concat([qSpike]);
    check('qulla: a near-zero-range today bar during market hours does not drag the ADR gate down',
      _qullaExactOK(qWithToday, 10.05, 100, 100, 0, 0, utcQ('2026-09-22T15:00:00')) === true);
    check('qulla: after the close, the same near-zero range counts and fails the ADR gate',
      _qullaExactOK(qWithToday, 10.05, 100, 100, 0, 0, utcQ('2026-09-22T21:00:00')) === false);

    // The coarse ADR slack. TradingView's column runs as low as 0.751x the
    // true 20-bar ADR, so a 0.9 gate rejects names that do qualify.
    setScreener('qulla', true);
    const src = applyFilters.toString();
    check('qulla: the coarse ADR gate allows for the column understating by 25%',
      src.includes("num('adrMin')*0.75"), 'slack must be 0.75, not 0.9');
    setScreener('sepa', true);

    // validateExact needs Supabase and a fetch per candidate, so the suite
    // cannot run it. Both gates below were verified by mutation to be
    // otherwise uncovered: deleting either left every test green. Shape
    // assertions are the weakest kind, so they are deliberately narrow —
    // each names the one expression that must survive a refactor.
    const vsrc = validateExact.toString();
    check('validateExact drops a row whose bar series flips price scale',
      /if\(\s*raw\s*&&\s*!bars\s*\)\s*r\._exactFail\s*=\s*true/.test(vsrc),
      'computing _barsSane is not enough — the row must actually be dropped');
    check('validateExact passes the move thresholds into _qullaExactOK',
      /_qullaExactOK\([^)]*move3Min[^)]*move6Min[^)]*\)/.test(vsrc),
      'without these the 3M/6M gates silently never run');
  }

  // 2026-09-23: a screener that matches ZERO stocks has nothing to scroll to,
  // so the scroll/switch-based review tracker could never mark it reviewed —
  // a user who genuinely reviewed all 7 types only got 1/7 counted, because 6
  // of them happened to find nothing that day. IN_JOURNAL is false in this
  // test harness (the page isn't iframed), so _maybeReportScanReviewed's
  // own IN_JOURNAL gate can't be exercised behaviourally here — these check
  // the two things that actually can be: the write path it calls into works
  // when reached, and it is wired into both of scan()'s real completion points.
  {
    const beforeSize = _reportedScreenerKeys.size;
    _recordScreenerReviewed('__test_key__');
    check('_recordScreenerReviewed adds the key so a repeat call is a no-op',
      _reportedScreenerKeys.has('__test_key__') && _reportedScreenerKeys.size === beforeSize + 1);
    _reportedScreenerKeys.delete('__test_key__');

    const esrc = _maybeReportScanReviewed.toString() + _scanEndAction.toString();
    check('_maybeReportScanReviewed gates on EMPTY results, not truthy results',
      /if\(!resultCount\)\s*return 'record'/.test(esrc) && /_recordScreenerReviewed\(activeScreener\)/.test(esrc),
      'must return when results.length is truthy, and record when it is not');

    const scsrc = scan.toString();
    const calls = (scsrc.match(/_maybeReportScanReviewed\(autoRun\)/g) || []).length;
    check('scan() calls _maybeReportScanReviewed at both its true completion points',
      calls === 2, 'only successful exact and non-exact completions count; failed validation does not — found ' + calls);
  }

  // 2026-12-15: a scan with a FEW results fits on screen, nothing scrolls, no scroll
  // event fires — so it was only counted if the user later switched to another
  // filter. The last filter open (or the only one) was never counted: the journal
  // showed 1/9 after a full round of scans.
  {
    check('a scan with results asks for the on-screen check instead of waiting for a scroll',
      _scanEndAction(2, false) === 'check', 'got ' + _scanEndAction(2, false));
    check('a scan with no results is recorded outright, auto or not',
      _scanEndAction(0, false) === 'record' && _scanEndAction(0, true) === 'record');
    check('a scan the page started by itself with results does not count as a review',
      _scanEndAction(5, true) === 'none', 'opening the app must not mark a filter reviewed');
    check('only the restore-behind-session path marks a scan automatic',
      /_autoScan=true;\s*scan\(true\)/.test(loadResultsCache.toString()),
      'a manual scan button must never set the flag');
  }

  // 2026-09-24: "reached the bottom" was measured against the bottom of the
  // whole PAGE, which sits below a SEPA explainer <details> and the footer. A
  // user who scrolled to the last stock and hit "back to top" never got there,
  // so most filters went uncounted (2/7 after reviewing most of them).
  {
    check('_resultsEndVisible: last row on screen counts even with page content below it',
      _resultsEndVisible(900, 950) === true);
    check('_resultsEndVisible: within the 40px tolerance counts',
      _resultsEndVisible(985, 950) === true);
    check('_resultsEndVisible: results still running off-screen does not count',
      _resultsEndVisible(2400, 950) === false);
    check('_maybeReportScreenerReviewed no longer measures against the document bottom',
      !/documentElement\.scrollHeight/.test(_maybeReportScreenerReviewed.toString()),
      'the page bottom is below the explainer and footer, not the results');
    check('the back-to-top button counts as a review of the current filter',
      /_recordScreenerReviewed\(activeScreener\)/.test(_scrollTopBtn.onclick.toString()),
      'clicking it is only possible after scrolling down through the results');
  }

  // 2026-09-25: Qullamaggie wants ADR ≥ ~4-5% and a prior move of 30%+ within
  // 1-3 months. At ADR 3 / 3M 20 the live scan returned 49 names (PSX, VEEV,
  // ANET — slow large caps); ADR 4 / 3M 30 returned 21, all real momentum names.
  // 2026-12-16: 3M back to 20 with ADR kept at 4 — 30 dropped names that had run
  // and then based (replay: 28 -> 43 of 146 breakouts listed in advance).
  {
    check('qulla defaults: ADR ≥ 4 and a 20% 3-month move',
      SCREENER_DEFAULTS.qulla.adrMin === 4 && SCREENER_DEFAULTS.qulla.move3Min === 20,
      'got adrMin ' + SCREENER_DEFAULTS.qulla.adrMin + ', move3Min ' + SCREENER_DEFAULTS.qulla.move3Min);
    const saved = localStorage.getItem('sepa_filters');
    try {
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 5, adrMin: 3, move3Min: 20 }));
      loadFilterPrefs();
      check('a saved old qulla default moves to the current one',
        num('adrMin') === 4 && num('move3Min') === 20,
        'got adrMin ' + num('adrMin') + ', move3Min ' + num('move3Min'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 5, adrMin: 3.5, move3Min: 25 }));
      loadFilterPrefs();
      check('v6 migration leaves a deliberately chosen qulla value alone',
        num('adrMin') === 3.5 && num('move3Min') === 25,
        'got adrMin ' + num('adrMin') + ', move3Min ' + num('move3Min'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 7, move3Min: 30 }));
      loadFilterPrefs();
      check('v8 migration moves a saved 30% 3-month default to 20', num('move3Min') === 20, 'got ' + num('move3Min'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 7, move3Min: 50 }));
      loadFilterPrefs();
      check('v8 migration leaves a chosen 3-month value alone', num('move3Min') === 50, 'got ' + num('move3Min'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: FILTERS_VERSION, move3Min: 30 }));
      loadFilterPrefs();
      check('a 30% chosen after v8 is kept', num('move3Min') === 30, 'got ' + num('move3Min'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 8, winBetaMin: 1, winRelVolMax: 1 }));
      loadFilterPrefs();
      check('v9 migration moves saved winners defaults to no beta gate and 1.5x volume', num('winBetaMin') === 0 && num('winRelVolMax') === 1.5, 'got ' + num('winBetaMin') + ', ' + num('winRelVolMax'));
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 8, winBetaMin: 1.5, winRelVolMax: 0.5 }));
      loadFilterPrefs();
      check('v9 migration leaves chosen winners values alone', num('winBetaMin') === 1.5 && num('winRelVolMax') === 0.5);
      check('winners presets label the real defaults', ['winBetaMin', 'winRelVolMax'].every(k => FIELD_PRESETS[k].find(x => /ברירת מחדל/.test(x[1]))?.[0] === SCREENER_DEFAULTS.winners[k]));
      check('the 20% 3-month preset is the one labelled default',
        FIELD_PRESETS.move3Min.find(x => /ברירת מחדל/.test(x[1]))?.[0] === SCREENER_DEFAULTS.qulla.move3Min);
      check('cleanbase still judges its Qullamaggie source at 30% over 3 months',
        /move3Min=asSource \? 30 :/.test(validateExact.toString()) && /validateExact\([^;]*signal, true\)/.test(_cleanbaseUniverse.toString()));
    } finally {
      if (saved == null) localStorage.removeItem('sepa_filters'); else localStorage.setItem('sepa_filters', saved);
    }
  }

  {
    openChart('NASDAQ:ABC', 'ABC', 'Abc Inc');
    check('journal button stays hidden outside the journal', $('modalJournal').hidden === true);
    closeModal();
  }

  {
    const host = document.createElement('div');
    host.innerHTML = _wlBrkHtml([{ t: 'AAA', date: '2026-09-22', pivot: 95.76, volX: 1.6 }, { t: 'BBB', date: '2026-09-21', pivot: 136.75, volX: 1.64 }]);
    const items = [...host.querySelectorAll('.wl-bo')];
    check('each watchlist breakout gets its own box with its own button',
      items.length === 2 && items.every(i => i.querySelectorAll('button').length === 1),
      items.map(i => i.textContent).join(' | '));
    check('breakout box reads as a sentence',
      items[1]?.querySelector('b')?.textContent === 'BBB' && items[1]?.querySelector('span')?.textContent === 'פרצה ב-21/09 מעל $136.75, ווליום פי 1.6',
      items[1]?.textContent);
  }

  {
    const saved = { ...colVis };
    try {
      check('settings: every display feature is on by default', FEATURE_DEFS.every(f => colVis[f.key] === true), JSON.stringify(FEATURE_DEFS.map(f => [f.key, colVis[f.key]])));
      $('colPickerWrap').style.display = '';
      const lay = layout; setLayout('gallery');
      check('settings: the gear is reachable in the gallery view too', getComputedStyle($('featWrap')).display !== 'none' && getComputedStyle($('colPickerWrap')).display === 'none');
      setLayout(lay);
      $('featBtn').click();
      check('settings: the gear opens one switch per feature', $('featPanel').classList.contains('open') && $('featToggles').querySelectorAll('input[type=checkbox]').length === FEATURE_DEFS.length);
      check('settings: columns and export live inside the gear menu, not in the toolbar',
        $('colPickerPanel').querySelectorAll('input[type=checkbox]').length === COL_DEFS.length
        && [...$('featPanel').querySelectorAll('button')].map(b => b.textContent).join('|') === 'העתק רשימה|ייצוא CSV'
        && ![...document.querySelectorAll('button')].some(b => /ייצוא CSV|העתק רשימה/.test(b.textContent) && !$('featPanel').contains(b)));
      $('featBtn').click();
      const v = { pivot: 341, distToPivot: -1, baseHigh: 408, distToBase: -17.3 };
      colVis.f_baseHigh = false;
      check('settings: base high off hides its line under the pivot', !/שיא הבסיס/.test(pivotHtml(v)) && /\$341/.test(pivotHtml(v)), pivotHtml(v));
      colVis.f_journalBtn = false;
      openChart('NASDAQ:ABC', 'ABC', 'Abc Inc');
      check('settings: journal button off stays hidden', $('modalJournal').hidden === true);
      closeModal();
    } finally {
      Object.keys(colVis).forEach(k => delete colVis[k]); Object.assign(colVis, saved);
    }
  }

  {
    const tiny = [...document.querySelectorAll('body *')].filter(el => el.offsetParent
      && [...el.childNodes].some(n => n.nodeType === 3 && /[\p{L}\d]{2}/u.test(n.textContent))
      && parseFloat(getComputedStyle(el).fontSize) < 11)
      .map(el => (el.className || el.tagName) + ' ' + getComputedStyle(el).fontSize + ' «' + el.textContent.trim().slice(0, 20) + '»');
    check('no visible text below 11px', tiny.length === 0, tiny.slice(0, 5).join(' | '));
    const ft = parseFloat(getComputedStyle(document.querySelector('.filter-title')).fontSize), fs = parseFloat(getComputedStyle(document.querySelector('.filter-sub')).fontSize);
    check('the filter panel title is larger than its subtitle', ft > fs, ft + ' vs ' + fs);
  }
  {
    // Viewport width varies by test runner, so a real-length message may not
    // force the wrap the fix guards against — pin the topbar itself to a
    // narrow width to force the overflow condition regardless of viewport.
    const topbar = document.querySelector('.topbar'), sb = document.getElementById('statBar');
    const savedW = topbar.style.width, savedHtml = sb.innerHTML;
    topbar.style.width = '360px';
    sb.innerHTML = '<span class="spinner"></span> מושך נתונים מ-TradingView… מושך נתונים מ-TradingView… מושך נתונים מ-TradingView…';
    check('a long loading message in statBar does not grow the topbar past its own height',
      topbar.getBoundingClientRect().height <= 54.5, topbar.getBoundingClientRect().height);
    check('the overflowing text is clipped, not left overlapping the filter panel below',
      sb.scrollWidth > sb.clientWidth, 'scrollWidth ' + sb.scrollWidth + ' clientWidth ' + sb.clientWidth);
    topbar.style.width = savedW; sb.innerHTML = savedHtml;
  }
  {
    const h1 = earnBadgeHtml(1), h5 = earnBadgeHtml(5), h3 = earnBadgeHtml(3), h10 = earnBadgeHtml(10), hNone = earnBadgeHtml(20);
    check('an imminent earnings badge (<=2 days) reads red', /class="earn-badge imminent"/.test(h1), h1);
    check('a soon earnings badge (3-5 days) reads yellow, not red', /class="earn-badge soon"/.test(h5) && !/imminent/.test(h5), h5);
    check('3 days away is still soon, not imminent', /class="earn-badge soon"/.test(h3), h3);
    check('6-14 days away gets the plain badge class', /class="earn-badge"/.test(h10) && !/soon|imminent/.test(h10), h10);
    check('more than 14 days away shows no badge at all', hNone === '', hNone);
    const host = document.createElement('div'); host.innerHTML = h1;
    check('the day count and its unit never touch — a digit glued to "י" reads as a geresh mark', / \d+ ימ&#39;/.test(host.innerHTML) || / \d+ ימ'/.test(h1), h1);
  }
  check('the rescan button and scan time sit next to the results tabs, not alone in the topbar',
    document.querySelector('.results-header .scan-status #scanBtn') != null
    && document.querySelector('.topbar #scanBtn') == null
    && document.querySelector('.results-header .scan-status #scanTime') != null, 'moved: ' + (document.querySelector('.results-header .scan-status #scanBtn') != null));
  check('the nightly scan banner is gone', !document.getElementById('dailyBanner') && typeof dismissDaily === 'undefined');

  // ── gallery card header on a narrow (tablet) card ──
  {
    const sec = '<span class="gbadge"><span class="gb-lbl">Cons. Discretionary</span> <b>#7</b></span>';
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:0;left:0;direction:rtl';
    host.innerHTML = '<div class="gcard" style="width:290px"><div class="gcard-head"><div class="gcard-left"><button class="star-btn off">☆</button><div class="gcard-id"><div class="gcard-symline"><span class="gcard-sym">IMAX</span><span class="gcard-price">$52.72</span></div><div class="gcard-name">IMAX Corp…</div></div></div><div class="gcard-badges"><span class="gbadge"><span class="gb-lbl">RS</span> <b>89</b></span>' + sec + '</div></div></div>';
    document.body.appendChild(host);
    const L = host.querySelector('.gcard-price').getBoundingClientRect(), B = host.querySelector('.gcard-badges').getBoundingClientRect();
    const rsLbl = host.querySelector('.gcard-badges .gb-lbl');
    check('gallery card: on a narrow card the badges never overlap the ticker and price', B.right <= L.left + 0.5 || B.left >= L.right - 0.5, JSON.stringify({ L: [L.left, L.right], B: [B.left, B.right] }));
    check('gallery card: the RS label is never the one that gets truncated', rsLbl.scrollWidth <= rsLbl.clientWidth);
    host.remove();
  }

  // ── cleanbase: a pullback that gives back the thrust is not a pause ──
  {
    const mkB = closes => closes.map((c, i) => ({ t: 1.7e9 + i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: i >= closes.length - 3 ? 800 : (i === closes.length - 4 ? 2000 : 1000) }));
    const flat = Array.from({ length: 66 }, (_, i) => 100 + (i % 2 ? 0.2 : -0.2));
    const deep = mkB([...flat, 108, 106.9, 103.5, 99]);
    const calm = mkB([...flat, 103, 102.8, 102.6, 102.5]);
    check('cleanbase: a thrust followed by three hard red days is too deep (TER shape)', _pullbackTooDeep(_quietPause(deep), _thrustPullback(deep)) === true);
    check('cleanbase: a thrust followed by small quiet days is kept', _pullbackTooDeep(_quietPause(calm), _thrustPullback(calm)) === false);
    const fall = mkB([...Array.from({ length: 56 }, (_, i) => 130 - i * 0.5), 102.4, 102.2, 102.5, 102.3, 102.4, 102.2, 102.3, 102.4, 102.2, 102.3, 102.2, 102.3, 102.2, 102.3]);
    check('cleanbase: quiet days inside a decline (under the 50-day average) are rejected (ABNB shape)', _pullbackTooDeep(_quietPause(fall), null) === true);
    const farOff = mkB([...Array.from({ length: 30 }, (_, i) => 150 - i * 1.6), ...Array.from({ length: 66 }, (_, i) => 98 + i * 0.06)]);
    const fq = _quietPause(farOff);
    check('cleanbase: a quiet base far below its 52-week high is not in a key area', fq.vs50 > 0 && fq.off52w < -15 && _pullbackTooDeep(fq, null) === true, JSON.stringify(fq));
  }

  // ── cleanbase: tight sideways base near the 52-week high (NSIT) ──
  {
    const mk2 = (closes, w) => closes.map((c, i) => ({ t: 1.7e9 + i * 86400, o: c, h: c * (1 + w), l: c * (1 - w), c, v: 1000 }));
    const run = Array.from({ length: 60 }, (_, i) => 100 + i * 0.8);
    const tight = mk2([...run, ...Array.from({ length: 20 }, (_, i) => 147 + (i % 3) * 0.4)], 0.012);
    const loose = mk2([...run, ...Array.from({ length: 20 }, (_, i) => 147 + (i % 2 ? 7 : -7))], 0.012);
    check('cleanbase: a tight sideways base just under the high passes the NSIT path', _tightNearHighOK(_tightNearHigh(tight)) === true, JSON.stringify(_tightNearHigh(tight)));
    check('cleanbase: a wide swinging range near the high does not', _tightNearHighOK(_tightNearHigh(loose)) === false);
    const far = mk2([...Array.from({ length: 30 }, () => 200), ...Array.from({ length: 50 }, (_, i) => 140 + (i % 3) * 0.3)], 0.012);
    check('cleanbase: a tight range far below the 52-week high does not', _tightNearHighOK(_tightNearHigh(far)) === false);
  }

  // ── journal hand-off origins ──
  check('journal hand-off: both journal origins are trusted, an unrelated one is not',
    TRUSTED_JOURNAL_ORIGINS.includes('https://davidtheking28-oss.github.io') && TRUSTED_JOURNAL_ORIGINS.includes('https://trading-journal-ashy-eta.vercel.app') && !TRUSTED_JOURNAL_ORIGINS.includes('https://evil.example'));

  // ── settings sync ──
  {
    const keep = {};
    ['sepa_mode','sepa_sort_x','sepa_prefs_dirty','sepa_layout'].forEach(k => { keep[k] = localStorage.getItem(k); });
    const wasTouched = _userTouched;
    localStorage.setItem('sepa_mode', 'watch'); localStorage.setItem('sepa_sort_x', '{"a":1}');
    const col = _collectPrefs();
    check('settings sync: collects the fixed keys and every sort bucket', col.sepa_mode === 'watch' && col.sepa_sort_x === '{"a":1}');
    check('settings sync: signature ignores key order', _prefsSig({ a: '1', b: '2' }) === _prefsSig({ b: '2', a: '1' }) && _prefsSig({ a: '1' }) !== _prefsSig({ a: '2' }));
    _userTouched = false; localStorage.removeItem('sepa_prefs_dirty');
    _queuePrefsPush(); clearTimeout(_prefsTimer);
    check('settings sync: a boot-time write with no user action is not pushed', localStorage.getItem('sepa_prefs_dirty') == null);
    _userTouched = true;
    _queuePrefsPush(); clearTimeout(_prefsTimer);
    check('settings sync: a user change is marked dirty until it reaches the server', localStorage.getItem('sepa_prefs_dirty') === '1');
    _reconcilePrefs({ sepa_mode: 'screen' });
    check('settings sync: a dirty local change is not overwritten by the server copy', localStorage.getItem('sepa_mode') === 'watch');
    localStorage.removeItem('sepa_prefs_dirty');
    _reconcilePrefs(_collectPrefs());
    check('settings sync: identical server copy changes nothing', localStorage.getItem('sepa_mode') === 'watch');
    _userTouched = wasTouched;
    Object.entries(keep).forEach(([k, v]) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v));
    localStorage.removeItem('sepa_sort_x');
  }

  {
    const hdr = document.querySelector('.filter-header');
    hdr.classList.add('hover-probe');
    const rule = [...document.styleSheets].flatMap(sh => [...sh.cssRules]).find(r => r.selectorText === '.filter-header:hover');
    check('sticky filter header stays opaque on hover (buttons must not show through)', !!rule && /var\(--surface\)/.test(rule.style.background || rule.cssText));
    hdr.classList.remove('hover-probe');
  }

  {
    const prevMap = sectorStrengthMap, prevScr = activeScreener;
    activeScreener = 'sepa';
    sectorStrengthMap = { Healthcare: 60, Technology: 50, Financials: 40, Energy: 30 };
    const html = sectorBadgeHtml('Healthcare', true);
    check('sector badge shows the sector ETF ticker, not a cut-off word', /gb-lbl">XLV</.test(html) && !/>Health</.test(html));
    check('every grouped sector maps to a fixed ETF ticker', Object.values(SECTOR_GROUPS).filter(g => !['Government','Other'].includes(g)).every(g => SECTOR_ETF[g]));
    sectorStrengthMap = prevMap; activeScreener = prevScr;
  }

  // ── extended above the 20-day mean: a tag everywhere, a score cut only in finviz ──
  {
    const base = { close: 100, SMA50: 80, SMA150: 75, SMA200: 70, price_52_week_high: 101, price_52_week_low: 40,
      market_cap_basic: 5e9, average_volume_10d_calc: 1e7, volume: 1e7, 'Perf.Y': 120, 'Perf.3M': 30, 'Perf.6M': 60, ADR: 4,
      earnings_release_next_date: 0, sector: 'Technology Services', description: 'x', exchange: 'NASDAQ' };
    const rowFor = ema => applyFilters([mkStock('T:X', { ...base, name: 'X', EMA20: ema })], { 'T:X': 90 },
      { skipFund: true, forceTickers: new Set(['X']) })[0];
    const far = rowFor(85), near = rowFor(95), edge = rowFor(100 / 1.099), none = rowFor(null);
    setScreener('finviz', true);
    check('extended: more than 10% above EMA20 carries the tag', extBadgeHtml(far).includes('מתוחה') && extBadgeHtml(far).includes('18%'), extBadgeHtml(far));
    check('extended: 5% and 9.9% above, or no EMA20, carry no tag', [near, edge, none].every(r => extBadgeHtml(r) === ''));
    const f = { ...far, eps: 10 }, g = { ...near, eps: 10 };
    check('extended: finviz takes 15% off the score', calcScore(f, 'finviz') === Math.round(calcScore(g, 'finviz') * 0.85),
      calcScore(f, 'finviz') + ' vs ' + calcScore(g, 'finviz'));
    for (const k of ['sepa', 'power', 'vcp', 'qulla', 'winners', 'growth', 'cleanbase'])
      check('extended: ' + k + ' keeps its score', calcScore({ ...f, emaDist: 1 }, k) === calcScore({ ...f, emaDist: 1, ema20Ext: 5 }, k));
    const keep = results, keepMode = mode;
    results = [{ ...f, score: calcScore(f, 'finviz'), scoreKind: 'finviz' }]; mode = 'screen';
    renderTable();
    const cell = $('tableView').querySelector('.score-cell'), tip = cell?.title || '';
    const parts = [...tip.matchAll(/: (-?\d+)\/(\d+)/g)].slice(1).map(m => +m[1]);
    check('extended: the table row shows the tag', $('tableView').textContent.includes('מתוחה'));
    check('finviz score tooltip: its own weights, summing to the score', tip.includes('/30') && tip.includes('15%')
      && parts.length === 5 && parts.every(v => v >= 0) && parts.reduce((x, y) => x + y, 0) === results[0].score, tip);
    results = keep; mode = keepMode;
    setScreener('commodities', true);
    check('extended: commodities carry no tag', extBadgeHtml(far) === '');
    check('extended: the gallery card draws the tag too', /extBadgeHtml\(r\)/.test(renderGallery.toString()));
    setScreener('sepa', true);
  }

  // ── score breakdown, colour and header height ──
  {
    const common = { sym: 'T:X', ticker: 'X', name: 'x', close: 50, rs: 92, eps: 40, rev: 30, perfY: 80, perf3: 10, fromHighPct: -3, rangePos: 0.9, adrPct: 6, sector: 'Technology', vol: 2e6, avgVol: 1e6 };
    const vcp = { lastDepth: 5, distToPivot: -2, contractions: 3, volDryUp: true, pivot: 51 };
    const kinds = [
      ['vcp', { vcp }, ['הידוק אחרון', 'מספר התכווצויות']],
      ['cleanbase', { vcp, pullback: { spanRatio: 0.2 }, pause: { volAvg: 0.6, rangeMax: 0.7 } }, ['הידוק התיקון', 'נרות שקטים']],
      ['cleanbase', { rangeSetup: { touches: 4, kind: 'breakout', since: 1, distPct: 1, height: 8, top: 49 } }, ['נגיעות בתקרה', 'מצב הפריצה']],
    ];
    const keep = results, keepMode = mode; mode = 'screen';
    for (const [k, extra, labels] of kinds) for (const eps of [40, -60]) {
      setScreener(k, true);
      const row = { ...common, ...extra, eps, scoreKind: k }; row.score = calcScore(row, k);
      _dataGen++; results = [row]; renderTable();
      const tip = $('tableView').querySelector('.score-cell').title;
      const parts = [...tip.matchAll(/: (-?\d+)\/(\d+)/g)].slice(1).map(m => [+m[1], +m[2]]);
      check('score tooltip: ' + k + ' (' + labels[0] + ', EPS ' + eps + ') shows its own terms and sums to the score',
        labels.every(l => tip.includes(l)) && !tip.includes('SEPA') && parts.reduce((x, y) => x + y[1], 0) === 100
        && parts.every(([v, max]) => v >= 0 && v <= max) && parts.reduce((x, y) => x + y[0], 0) === row.score, tip);
    }
    const probe = c => { const e = document.createElement('i'); e.style.color = c; document.body.appendChild(e); const v = getComputedStyle(e).color; e.remove(); return v; };
    const green = probe('var(--green)');
    const greenIn = el => [...el.querySelectorAll('*')].filter(e => e.textContent.trim() && !e.children.length && getComputedStyle(e).color === green && getComputedStyle(e).display !== 'none' && !e.closest('.score-cell')).map(e => e.textContent);
    setScreener('sepa', true);
    results = [{ ...common, scoreKind: 'sepa', score: 85 }]; renderTable();
    check('colour: a strong row is green on the score, the RS rating and the positive figures', greenIn($('tableView')).join() === '92,80.0%,40.0%,30.0%'
      && getComputedStyle($('tableView').querySelector('.score-val')).color === green, JSON.stringify(greenIn($('tableView'))));
    _dataGen++; results = [{ ...common, eps: -20, scoreKind: 'sepa', score: 85 }]; renderTable();
    check('colour: a negative figure still reads red', [...$('tableView').querySelectorAll('.neg')].some(e => getComputedStyle(e).color === probe('var(--red)')));
    renderGallery();
    check('colour: in the gallery the positive figures are green next to the RS rating', greenIn($('galleryView')).join() === 'RS,92,▲,-3.0%', JSON.stringify(greenIn($('galleryView'))));
    {
      const keepAll = allResults, colours = () => [...$('tableView').querySelectorAll('.score-val')].map(e => getComputedStyle(e).color);
      const yellow = probe('var(--yellow)'), grey = probe('var(--text3)'), keepCol = colVis.score, keepKey = sortKey, keepDir = sortDir;
      colVis.score = true; sortKey = 'score'; sortDir = -1;
      const ten = [53, 50, 48, 45, 40, 35, 30, 25, 20, 14].map((score, i) => ({ ...common, ticker: 'T' + i, sym: 'X:T' + i, scoreKind: 'cleanbase', score }));
      setScreener('cleanbase', true); _dataGen++; allResults = ten; results = [...ten]; renderTable();
      check('score colour: the top fifth of the screener is green, the next 30% yellow, the rest grey',
        JSON.stringify(colours()) === JSON.stringify([green, green, yellow, yellow, yellow, grey, grey, grey, grey, grey]), JSON.stringify(colours()));
      _dataGen++; results = ten.slice(5); renderTable();
      check('score colour: filtering the list does not recolour the rows left', colours().length === 5 && colours().every(c => c === grey), JSON.stringify(colours()));
      _dataGen++; allResults = ten.slice(0, 4); results = [...allResults]; renderTable();
      check('score colour: under five results the fixed 80/60 scale applies', colours().length === 4 && colours().every(c => c === grey), JSON.stringify(colours()));
      allResults = keepAll; colVis.score = keepCol; sortKey = keepKey; sortDir = keepDir;
    }
    for (const k of ['sepa', 'power', 'vcp', 'cleanbase', 'stage2', 'qulla', 'finviz', 'winners', 'growth', 'commodities']) {
      setScreener(k, true);
      _dataGen++; results = [{ ...common, scoreKind: k, score: 60 }]; renderTable();
      const head = [...$('tableView').querySelectorAll('th, th [title]')].map(e => e.title).find(x => x && x.includes('0–100')) || '';
      const nums = (str, re) => [...str.matchAll(re)].map(m => +m[1]).sort((x, y) => x - y).join();
      const weights = nums(head, /\((\d+)%\)/g), maxes = nums($('tableView').querySelector('.score-cell').title, /\n[^\n]*\/(\d+)/g);
      check('score header: ' + k + ' describes its own formula', k === 'cleanbase' ? head.includes('בסיס נקי') && !weights : !!weights && weights === maxes, head);
    }
    const keepMap = sectorStrengthMap;
    setScreener('sepa', true);
    sectorStrengthMap = { S1: 60, S2: 40, S3: 20 };
    const tone = s => { const e = document.createElement('div'); e.innerHTML = sectorBadgeHtml(s); document.body.appendChild(e); const v = getComputedStyle(e.firstElementChild).color; e.remove(); return v; };
    check('colour: the sector rank is green in the top third, yellow in the middle, grey last',
      tone('S1') === green && tone('S2') === probe('var(--yellow)') && tone('S3') === probe('var(--text3)'), [tone('S1'), tone('S2'), tone('S3')].join(' '));
    sectorStrengthMap = keepMap;
    results = keep; mode = keepMode;
    check('header: saved results on open collapse the criteria panel', [...document.scripts].some(x => /if\(loadResultsCache\(\)\)\{ \$\('filterPanel'\)\.classList\.remove\('open'\)/.test(x.textContent)));
    check('header: the sector strip and the performance panel share one row', $('sectorStrength').parentElement === $('perfPanel').parentElement
      && getComputedStyle($('perfPanel').parentElement).display === 'flex');
  }

  // ── stage2 ("שיטת אוניל"): a leader's base, by the rules of O'Neil's book ──
  {
    const o = { runMin: 30, baseWeeks: 7, depthMax: 33, volMin: 1.5, within: 10, above: 5, below: 5 };
    const line = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * (i + 1) / n);
    // Closes: a year-long climb from `from` to the 100 lip, then the base.
    const build = (base, last = [], from = 50) => {
      const out = [...line(from, 100, 150), ...base].map((c, i) => ({ t: 1.6e9 + i * 86400, o: c, h: c, l: c, c, v: 1000 }));
      last.forEach(([c, v = 1000]) => out.push({ t: out.at(-1).t + 86400, o: c, h: c, l: c, c, v }));
      return out;
    };
    const one = (...a) => _oneil(build(...a), o);
    const flat = (n = 40, low = 90) => [...line(100, low, 10), ...line(low, 98, n - 10)];
    const cup = (low = 75) => [...line(100, low, 15), ...line(low, low, 15), ...line(low, 98, 15)];
    const hit = build(flat(), [[103, 2000]]), g = _oneil(hit, o);
    check('oneil: a close through a flat base on double volume is a breakout', g?.kind === 'break' && g.type === 'flat' && g.pivot === 100 && g.weeks === 8 && Math.abs(g.volX - 2) < 0.01, JSON.stringify(g));
    check('oneil: volume must be 50% above normal, not 40%', one(flat(), [[103, 1400]])?.kind === 'near' && one(flat(), [[103, 1500]])?.kind === 'break');
    check('oneil: still under the pivot reads as approaching', one(flat())?.kind === 'near');
    check('oneil: more than 5% under the pivot is not approaching', one(flat(), [[94.9]]) === null);
    check('oneil: more than 5% over the pivot is out of the buy range', one(flat(), [[103, 2000], [106]]) === null);
    check('oneil: back under the pivot after the breakout is out', one(flat(), [[103, 2000], [99]]) === null);
    const held = n => one(flat(), [[103, 2000], ...Array.from({ length: n }, () => [102])]);
    check('oneil: a breakout counts for 10 sessions and then drops off', held(9)?.kind === 'break' && held(10) === null);
    check('oneil: the climb before the base must be 30%', one(flat(), [], 75) === null && one(flat(), [], 70)?.kind === 'near');
    const steep = n => _oneil([...line(50, 60, 130), ...line(60, 100, 20), ...flat(n)].map((c, i) => ({ t: 1.6e9 + i * 86400, o: c, h: c, l: c, c, v: 1000 })), o);
    check('oneil: a flat base needs 6 weeks', steep(24) === null && steep(31)?.type === 'flat');
    check('oneil: a rounded 25% base is a cup, bought at its high', one(cup())?.type === 'cup' && one(cup()).pivot === 100);
    check('oneil: a base deeper than 33% is rejected', one(cup(66)) === null && one(cup(68))?.type === 'cup');
    check('oneil: a V-shaped base is rejected', one([...line(100, 75, 20), ...line(75, 98, 20)].map((c, i) => i > 17 && i < 22 ? c : Math.max(c, 85))) === null);
    const handle = one([...cup().slice(0, -1), ...line(98, 96, 8), ...line(96, 95, 1)].slice());
    check('oneil: a drift down after the cup is a handle, bought at the handle high', handle?.type === 'handle' && handle.pivot < 98 && handle.pivot > 95, JSON.stringify(handle));
    const w = one([...line(100, 75, 12), ...line(75, 90, 12), ...line(90, 74.5, 12), ...line(74.5, 88, 6)]);
    check('oneil: two lows at the same price are a double bottom, bought at the middle peak', w?.type === 'double' && w.pivot === 90, JSON.stringify(w));
    const after = p => _oneil([...line(p, p, 120).map((c, i) => ({ t: 1.5e9 + i * 86400, o: c, h: c, l: c, c, v: 1000 })), ...build(flat())], o);
    check('oneil: under the 200-day average is out', after(600) === null && after(100)?.kind === 'near');
    setScreener('stage2', true);
    const d = SCREENER_DEFAULTS.stage2;
    check('stage2: the panel opens on the approved thresholds', [num('s2RsMin'), num('s2EpsMin'), num('s2RunMin'), num('s2BaseWeeks'), num('s2DepthMax'), num('s2VolMin'), num('s2Within'), num('s2Above'), num('s2Below')].join() === '80,20,30,7,33,1.5,10,5,5');
    check('stage2: only its own fields and the base filters show', [...document.querySelectorAll('#filterPanel .filter-section:first-child .field')].filter(e => getComputedStyle(e).display !== 'none')
      .every(e => e.classList.contains('f-stage2') || e.classList.contains('f-base')));
    setScreener('vcp', true);
    check('stage2: its fields stay hidden in the other screeners', getComputedStyle($('s2VolMin').closest('.field')).display === 'none');
    setScreener('stage2', true);
    const base = { close: 100, SMA150: 95, price_52_week_high: 105, price_52_week_low: 60, market_cap_basic: 5e9, average_volume_10d_calc: 1e6, volume: 1e6, description: 'x', exchange: 'NASDAQ' };
    const eps = v => ({ earnings_per_share_diluted_yoy_growth_fq: v });
    const uni = [['UP', { SMA200: 90, ...eps(20) }], ['NOEPS', { SMA200: 90 }], ['YOUNG', eps(50)], ['WEAKRS', eps(50)], ['LOWEPS', eps(19)], ['DOWN', { SMA200: 105, ...eps(50) }], ['DEAL', { ADR: 0.4, ...eps(50) }]]
      .map(([n, x]) => mkStock('S:' + n, { ...base, ...x, name: n }));
    const rsFor = Object.fromEntries(uni.map(u => [u.s, u.s === 'S:WEAKRS' ? 79 : 80]));
    check('oneil coarse pass: RS 80, quarterly EPS +20% or not reported, above the 200-day, no buyout targets', eqSet(tickers(applyFilters(uni, rsFor)), ['UP', 'NOEPS', 'YOUNG']), tickers(applyFilters(uni, rsFor)).join());
    const keepMap = sectorStrengthMap; sectorStrengthMap = { A: 60, B: 10 };
    const sr = { rs: 85, eps: 30, rev: 10, epsFyGrowth: 10, sector: 'B', stage2: g }, sc0 = calcScore(sr, 'stage2');
    check('oneil score: sales, yearly profit and a leading sector each add to it', calcScore({ ...sr, rev: 40 }, 'stage2') > sc0 && calcScore({ ...sr, epsFyGrowth: 40 }, 'stage2') > sc0 && calcScore({ ...sr, sector: 'A' }, 'stage2') > sc0);
    let off = 0;
    for (let i = 0; i < 400; i++) {
      const x = { ...sr, rs: 80 + i % 20, eps: i * 1.7 - 60, rev: i % 53, epsFyGrowth: i % 47, sector: i % 2 ? 'A' : 'B', stage2: { ...g, dist: (i % 50) / 10 } }, sc = calcScore(x, 'stage2');
      const parts = _stage2Shown(x, sc, epsPenalty(x.eps));
      if (parts.reduce((a, p) => a + p[1], 0) !== sc || parts.some(p => p[1] < 0 || p[1] > p[2])) off++;
    }
    check('oneil score: the listed parts add up and none passes its maximum', off === 0, String(off));
    sectorStrengthMap = keepMap;
    check('oneil badge: names the base', stage2BadgeHtml({ stage2: g }).includes('>בסיס שטוח<') && !stage2BadgeHtml({ stage2: { ...g, type: '<b>' } }).includes('<b>'));
    {
      const keep = localStorage.getItem('sepa_filters');
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 9, s2DepthMax: 35, s2VolMin: 1.4 })); loadFilterPrefs();
      const moved = [num('s2DepthMax'), num('s2VolMin')].join();
      localStorage.setItem('sepa_filters', JSON.stringify({ v: 9, s2DepthMax: 25, s2VolMin: 2 })); loadFilterPrefs();
      check('oneil prefs: old defaults move to the book, a chosen value stays', moved === '33,1.5' && [num('s2DepthMax'), num('s2VolMin')].join() === '25,2', moved);
      keep == null ? localStorage.removeItem('sepa_filters') : localStorage.setItem('sepa_filters', keep);
      setScreener('stage2', true);
    }
    const row = { rs: 70, eps: 20, rev: 10, stage2: g };
    check('stage2 score: a confirmed breakout outranks the same stock still waiting', calcScore(row, 'stage2') > calcScore({ ...row, stage2: { ...g, kind: 'near', volX: null } }, 'stage2'));
    check('stage2 badge: names the breakout date or the wait', /פרצה <bdi>\d\d\/\d\d/.test(stage2BadgeHtml({ stage2: g })) && stage2BadgeHtml({ stage2: { ...g, kind: 'near' } }).includes('לקראת פריצה') && stage2BadgeHtml({}) === '');
    check('overlap badge: names the other screeners and ignores unknown keys', alsoBadgeHtml({ also: ['finviz', '<b>'] }).includes('גם ב: מומנטום שנתי<') && alsoBadgeHtml({ also: [] }) === '');
    check('pivot colour: 4% over is inside the stage2 buy range, extended elsewhere', !pivotHtml({ pivot: 100, distToPivot: 4, buyMax: 5 }).includes('--red') && pivotHtml({ pivot: 100, distToPivot: 4 }).includes('--red'));
    const rows = [{ ticker: 'FV' }, { ticker: 'NONE' }];
    const fv = { ...base, SMA50: 98, SMA200: 90, 'Perf.Y': 50, average_volume_90d_calc: 1e6 };
    const keepVal = _valBars.get('FV'), keepNone = _valBars.get('NONE');
    const stub = { bars: hit, t: Date.now(), key: _closedSessionKey(Date.now()) };
    _valBars.set('FV', stub); _valBars.set('NONE', stub); const keepSpy = _valBars.get('SPY'); _valBars.set('SPY', stub);
    const keepFetch = window.fetch; window.fetch = async () => ({ ok: false, json: async () => ({}) });
    await _tagAlsoIn(rows, [mkStock('S:FV', { ...fv, name: 'FV' }), mkStock('S:NONE', { ...fv, name: 'NONE', 'Perf.Y': 5 })], {});
    window.fetch = keepFetch;
    for (const [k, v] of [['FV', keepVal], ['NONE', keepNone], ['SPY', keepSpy]]) v ? _valBars.set(k, v) : _valBars.delete(k);
    check('overlap: each result is tagged with the screeners it really passes', rows[0].also.join() === 'finviz' && rows[1].also.length === 0 && _asScreener === null, JSON.stringify(rows));
    setScreener('sepa', true);
  }

  // ── buyout targets pinned under the offer price ──
  {
    const base = { close: 100, SMA50: 95, SMA150: 90, SMA200: 85, price_52_week_high: 101, price_52_week_low: 40,
      market_cap_basic: 5e9, average_volume_10d_calc: 2e6, average_volume_30d_calc: 2e6, average_volume_90d_calc: 2e6, volume: 1e6,
      'Perf.Y': 150, 'Perf.3M': 60, 'Perf.6M': 90, 'High.1M': 101, beta_5_year: 1.5, earnings_release_next_date: 0,
      sector: 'Technology Services', description: 'x', exchange: 'NASDAQ', 'Volatility.D': 2, 'Volatility.M': 5,
      earnings_per_share_diluted_yoy_growth_fq: 60, total_revenue_yoy_growth_fq: 60, gross_margin: 60,
      earnings_per_share_diluted_fy: 2, earnings_per_share_forecast_next_fy: 3 };
    const uni = [mkStock('P:DEAL', { ...base, name: 'DEAL', ADR: 0.36 }), mkStock('P:CALM', { ...base, name: 'CALM', ADR: 1.1 })];
    const rs = { 'P:DEAL': 95, 'P:CALM': 95 };
    for (const k of ['power', 'vcp', 'finviz', 'winners', 'growth']) {
      setScreener(k, true);
      const out = tickers(applyFilters(uni, rs));
      check('buyout target: dropped from ' + k + ', a calm stock stays', eqSet(out, ['CALM']), 'got ' + JSON.stringify(out));
    }
    const forced = tickers(applyFilters(uni, rs, { skipFund: true, forceTickers: new Set(['DEAL']) }));
    check('buyout target: still listed when it is on the watchlist', forced.includes('DEAL'));
    check('buyout target: the cleanbase range pool applies the same cut', /_pinnedDeal\(d\[C\.ADR\], r\.close\)/.test(_cleanbaseUniverse.toString()));
  }
  {
    const host = document.createElement('div');
    host.innerHTML = '<div class="score-cell"><span class="score-track"><span class="score-fill" style="width:50%"></span></span></div>';
    document.body.appendChild(host);
    const w = host.querySelector('.score-fill').getBoundingClientRect().width, t = host.querySelector('.score-track').getBoundingClientRect().width;
    check('score bar: the fill is drawn at the score width', t > 0 && Math.abs(w - t / 2) < 1, 'fill ' + w + ' of ' + t);
    host.remove();
  }

  {
    const t = document.querySelector('.filter-title').getBoundingClientRect(), a = document.querySelector('.filter-arrow').getBoundingClientRect();
    check('filter header: the arrow sits right beside the title', a.width > 0 && t.left - a.right >= 0 && t.left - a.right <= 16, 'gap ' + (t.left - a.right));
  }

  {
    const host = document.createElement('div');
    host.id = 'tableView';
    host.innerHTML = '<span class="mn pos">+5%</span><span class="mn neg">-5%</span>';
    document.body.appendChild(host);
    const [up, dn] = host.querySelectorAll('.mn').values();
    const gc = getComputedStyle(up).color, rc = getComputedStyle(dn).color;
    check('results table: positive figures are green and negative red', gc !== getComputedStyle(document.body).color && gc !== rc, gc + ' / ' + rc);
    host.remove();
  }

  setScreener('sepa', true); // restore
  return R;
})()
