import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { measure, scenario, parseTerms, defaults } from "../lib/scenarios.ts";

test("Simulation uses exactly 20 completed consecutive candles, including true gaps, and ignores the open candle", () => {
  const t = 1800000000;
  const history = Array.from({ length: 20 }, (_, i) => ({
    time: t - (20 - i) * 3600,
    open: 100,
    high: 104,
    low: 98,
    close: 102,
    volume: 1,
  }));
  const info = measure(
    [...history, { ...history[0], high: 100000, time: t }],
    3600,
    t,
  );
  assert.deepEqual(info, { high: 104, low: 98, tr: 6, asOf: t });
  assert.equal(measure(history.slice(1), 3600, t), null);
  assert.equal(measure(history, 3600, t + 3600), null);
  assert.equal(
    measure(
      history.map((b, i) => (i === 10 ? history[9] : b)),
      3600,
      t,
    ),
    null,
  );
  assert.equal(
    measure(
      history.map((b) => ({ ...b, low: 100, high: 100, close: 100 })),
      3600,
      t,
    ),
    null,
  );
  history[5] = { ...history[5], close: 111, high: 111 };
  assert.equal(measure(history, 3600, t).tr, (13 + 13 * 6) / 14);
});
const exampleRange = { high: 50000, low: 44000, tr: 800, asOf: 1800000000 };
test("Linear margin targets include both entry and exit fees for long and short", () => {
  for (const leverage of [1, 3, 5, 10, 20, 50, 100]) {
    for (const fee of [0, 0.02, 0.05, 0.08]) {
      const terms = { leverage, fee, profit: 15, loss: 20, custom: 45678.87 };
      for (const side of ["long", "short"]) {
        const plan = scenario(side, exampleRange, terms);
        assert.ok(plan);
        const margin = plan.entry / leverage;
        const net = (x) =>
          (100 *
            ((side === "long" ? x - plan.entry : plan.entry - x) -
              (plan.entry * fee) / 100 -
              (x * fee) / 100)) /
          margin;
        assert.ok(net(plan.profit) >= 15 - 1e-8 && net(plan.profit) < 15.003);
        assert.ok(net(plan.stop) >= -20 - 1e-8 && net(plan.stop) < -19.997);
        assert.ok(Math.abs(net(plan.even)) < 0.003);
        assert.ok(
          side === "long"
            ? plan.stop < plan.entry && plan.entry < plan.profit
            : plan.profit < plan.entry && plan.entry < plan.stop,
        );
      }
    }
  }
});
test("Increasing leverage tightens the entry buffer and required target distance", () => {
  for (const dir of ["long", "short"]) {
    const a = scenario(dir, exampleRange, parseTerms(defaults));
    const b = scenario(
      dir,
      exampleRange,
      parseTerms({ ...defaults, leverage: "20" }),
    );
    assert.ok(
      dir === "long"
        ? a.entry > b.entry && b.entry >= exampleRange.low
        : a.entry < b.entry && b.entry <= exampleRange.high,
    );
    assert.ok(Math.abs(b.entry - b.profit) < Math.abs(a.entry - a.profit));
    assert.ok(Math.abs(b.entry - b.stop) < Math.abs(a.entry - a.stop));
  }
});
test("Unavailable scenarios and invalid inputs never produce unfillable prices", () => {
  for (const overrides of [
    { leverage: "0" },
    { leverage: "-3" },
    { leverage: "1.5" },
    { leverage: "101" },
    { leverage: "50" },
    { fee: "" },
    { loss: "0" },
    { profit: "NaN" },
    { custom: "-1" },
  ]) {
    assert.equal(typeof parseTerms({ ...defaults, ...overrides }), "string");
  }
  const terms = parseTerms({ ...defaults, leverage: "1", profit: "100" });
  assert.equal(scenario("short", exampleRange, terms), null);
  assert.ok(scenario("long", exampleRange, terms));
  const free = parseTerms({
    ...defaults,
    custom: "50000",
    leverage: "10",
    loss: "5",
    profit: "10",
    fee: "0",
  });
  const l = scenario("long", exampleRange, free),
    s = scenario("short", exampleRange, free);
  assert.deepEqual(
    [l.entry, l.profit, l.stop, s.entry, s.profit, s.stop],
    [50000, 50500, 49750, 50000, 49500, 50250],
  );
});
import {
  aggregateBars,
  applyQuote,
  collectTrade,
  mergeLiveBars,
  average,
  candleUrl,
  parseBars,
  parseQuote,
  mergeBars,
  kstTime,
} from "../lib/candles.ts";

const startTime = Date.parse("2026-12-15T00:00:00Z") / 1000;
const snapshot = (i) => [
  startTime + i * 3600,
  10 + i,
  20 + i,
  12 + i,
  16 + i,
  21 + i,
];
test("Candle parsing, paging and chart hours are aligned to exchange time", () => {
  const bars = parseBars(
    [snapshot(1), snapshot(0), snapshot(0)],
    3600,
    (startTime + 2 * 3600) * 1000,
  );
  assert.equal(bars.length, 2);
  assert.deepEqual(bars[0], {
    time: startTime,
    open: 12,
    high: 20,
    low: 10,
    close: 16,
    volume: 21,
  });
  assert.equal(kstTime(bars[0].time), "2026-12-15 09:00:00");
  const url = new URL(candleUrl(14400, startTime));
  assert.equal(url.searchParams.get("granularity"), "3600");
  assert.equal(
    Date.parse(url.searchParams.get("end")),
    (startTime - 3600) * 1000,
  );
  assert.equal(mergeBars(bars, [{ ...bars[0], close: 18 }])[0].close, 18);
  assert.throws(() =>
    parseBars([[startTime, 14, 12, 10, 11, 1]], 3600, startTime * 1000),
  );
});
test("4h groups use the first open, last close, extrema and total volume. Unobserved hours never become zero", () => {
  const now = (startTime + 4 * 3600 + 2) * 1000;
  const input = parseBars([0, 1, 2, 3, 4].map(snapshot), 14400, now);
  const output = aggregateBars(input, 14400, now);
  assert.deepEqual(output[0], {
    time: startTime,
    open: 12,
    high: 23,
    low: 10,
    close: 19,
    volume: 90,
  });
  assert.equal(output[1].time, startTime + 14400);
  assert.equal(aggregateBars(input.slice(1), 14400, now).length, 1);
  assert.equal(
    aggregateBars([input[0], ...input.slice(2)], 14400, now)[0].time,
    startTime + 14400,
  );
});
test("A moving average restarts after an exchange gap", () => {
  const input = parseBars(
    [0, 1, 2, 4, 5, 6].map(snapshot),
    3600,
    (startTime + 7 * 3600) * 1000,
  );
  assert.deepEqual(average(input, 3, 3600), [null, null, 17, null, null, 21]);
});
test("WebSocket and fallback prices change the active candle and preserve reported BTC volume", () => {
  const at = startTime * 1000 + 2000,
    time = new Date(at).toISOString();
  const input = parseBars([snapshot(0)], 3600, at);
  const q = parseQuote(
    {
      price: "26",
      time,
      product_id: "BTC-USD",
      open_24h: "20",
      high_24h: "22",
      low_24h: "8",
      volume_24h: "123",
    },
    at,
  );
  assert.equal(q.high, 26);
  assert.equal(q.volume, 123);
  assert.equal(
    parseQuote({ price: "26", time }, at, { open: "20", low: "8" }).open,
    20,
  );
  assert.throws(() => parseQuote({ price: "26", time }, at + 121000));
  assert.throws(() =>
    parseQuote({ price: "26", time, product_id: "ETH-USD" }, at),
  );
  const live = applyQuote(input, q, 3600);
  assert.equal(live[0].close, 26);
  assert.equal(live[0].high, 26);
  assert.equal(live[0].volume, 21);
  assert.equal(input[0].close, 16);
  assert.equal(
    applyQuote(input, { ...q, at: at + 3600000 }, 3600).at(-1).volume,
    null,
  );
  assert.equal(applyQuote(input, { ...q, at: at + 7200000 }, 3600).length, 1);
});
test("Live candles follow latest trades only, accumulating wicks without mutating model input", () => {
  const at = startTime * 1000;
  const bars = parseBars([snapshot(0)], 3600, at);
  const tick = (ms, price) => ({ at: at + ms, price, mark: 199 });
  const a = mergeLiveBars(bars, 3600, at, tick(1000, 29), null);
  const b = mergeLiveBars(bars, 3600, at, tick(2000, 5), a);
  const newer = [{ ...bars[0], volume: 43 }];
  const c = mergeLiveBars(newer, 3600, at + 1500, tick(1600, 50), b);
  assert.deepEqual(c.bars[0], {
    ...bars[0],
    low: 5,
    high: 29,
    close: 5,
    volume: 43,
  });
  const d = mergeLiveBars(newer, 3600, at + 3000, tick(2000, 5), c);
  assert.equal(d.bars[0].close, 16);
  assert.equal(mergeLiveBars(newer, 60, at + 3000, null, d).bars[0].high, 20);
  assert.deepEqual(bars[0], {
    time: startTime,
    open: 12,
    high: 20,
    low: 10,
    close: 16,
    volume: 21,
  });
});
test("First trades roll a live candle exactly once before the exchange catches up", () => {
  const at = startTime * 1000;
  const bars = parseBars([snapshot(0)], 60, at);
  const update = (ms, price, prev) =>
    mergeLiveBars(bars, 60, at, { at: at + ms, price }, prev);
  const a = update(59999, 24, null);
  const b = update(60000, 23, a);
  const c = update(90000, 22, b);
  assert.equal(c.bars.length, 2);
  assert.equal(c.bars[0].close, 24);
  assert.deepEqual(c.bars[1], {
    time: startTime + 60,
    open: 23,
    high: 23,
    low: 22,
    close: 22,
    volume: null,
  });
  const exchange = [...bars, { ...c.bars[1], open: 22, volume: 12, close: 23 }];
  const d = mergeLiveBars(exchange, 60, at + 80000, null, c);
  assert.equal(d.bars.length, 2);
  assert.equal(d.bars[1].close, 22);
  assert.equal(d.bars[1].volume, 12);
  assert.equal(d.bars[1].open, 22);
  assert.equal(update(120000, 25, null).bars.length, 1);
});
test("Spot trades between display frames retain extrema and reset on minute boundaries", () => {
  const at = startTime * 1000;
  const q = (ms, price) => ({ at: at + ms, price, high: 88, low: 1 });
  const a = collectTrade(null, q(100, 25));
  const b = collectTrade(a, q(110, 7));
  const c = collectTrade(b, q(120, 21));
  assert.equal(collectTrade(c, q(105, 80)), c);
  const bars = parseBars([snapshot(0)], 60, at);
  assert.deepEqual(applyQuote(bars, c, 60)[0], {
    ...bars[0],
    close: 21,
    high: 25,
    low: 7,
  });
  assert.deepEqual(collectTrade(c, q(60000, 15)).range, {
    first: at + 60000,
    open: 15,
    high: 15,
    low: 15,
  });
});
import {
  mergeHours,
  parsePrices,
  parseFx,
  surgeAt,
  chartSpikes,
  labeledSpikes,
  amount,
  compact,
  heatLevel,
  dayState,
  nextRun,
} from "../lib/analysis.ts";
import {
  simulate,
  normalize,
  summary,
  dayOf,
  canCollect,
  change,
  problem,
  sum,
  classify,
  report,
} from "../lib/market.ts";
const day1 = simulate("reset"),
  day2 = simulate("recover", day1);

const hour = 3600000;
const end = Date.parse("2026-12-13T14:00:00Z");
const row = (ago, totalUsd = 100) => ({
  hour: new Date(end - ago * hour).toISOString(),
  totalUsd,
});

test("The latest 48-hour feed wins overlapping timestamps. Missing hours stay empty", () => {
  const m = mergeHours(
    [row(1), row(0)],
    [row(192), row(191), row(1, 50), row(3), row(-1)],
  );
  assert.equal(m.size, 4);
  assert.equal(m.get(end - hour).totalUsd, 100);
  assert.equal(m.has(end - 2 * hour), false);
  assert.deepEqual(
    [0, 1, 9999, 10000, 100000, 500000, 1000000, 5000000, 10000000].map(
      heatLevel,
    ),
    [0, 1, 1, 2, 3, 4, 5, 6, 7],
  );
});

const spikeFixture = () => {
  const start = Date.UTC(2026, 11, 1, 0);
  const rows = new Map();
  for (let i = 0; i < 27; i++) {
    const totalUsd = i < 24 ? 100 : i === 24 ? 300 : i === 25 ? 1000 : 700;
    const longUsd = totalUsd * (i === 25 ? 0.2 : 0.8);
    const t = start + i * hour;
    rows.set(t, {
      hour: new Date(t).toISOString(),
      symbol: "BTCUSDT",
      totalUsd,
      longUsd,
      shortUsd: totalUsd - longUsd,
    });
  }
  return { rows, at: (start + 24 * hour) / 1000, now: start + 27 * hour };
};
test("Spike markers require exact candles and completed hourly source data, and distinguish which side dominated", () => {
  const { rows, at, now } = spikeFixture();
  const bars = [{ time: at }, { time: at + 3600 }, { time: at + 7200 }];
  const result = chartSpikes(rows, 3, 3600, bars, now);
  assert.deepEqual(
    result.events.map((e) => e.side),
    ["long", "short", "long"],
  );
  assert.equal(result.byBar.get(at).ratio, 3);
  assert.equal(chartSpikes(rows, 3, 3600, bars, now - 1).events.length, 2);
  assert.equal(chartSpikes(rows, 5, 3600, bars, now).events.length, 1);
  assert.equal(
    chartSpikes(rows, 2, 3600, bars.slice(1), now).byBar.has(at),
    false,
  );
  rows.delete(at * 1000 - 3 * hour);
  assert.equal(chartSpikes(rows, 2, 3600, bars, now).comparable, 0);
});
test("A minute chart anchors only the last bar of the hour. A wider candle has one peak but retains all of its hourly events", () => {
  const { rows, at, now } = spikeFixture();
  for (const step of [60, 300, 900]) {
    const bars = Array.from({ length: 3600 / step }, (_, i) => ({
      time: at + i * step,
    }));
    assert.deepEqual(
      chartSpikes(rows, 3, step, bars, now).events.map((x) => x.bar),
      [at + 3600 - step],
    );
    assert.equal(
      chartSpikes(rows, 3, step, bars.slice(0, -1), now).events.length,
      0,
    );
  }
  for (const step of [14400, 86400]) {
    const group = chartSpikes(rows, 3, step, [{ time: at }], now);
    assert.equal(group.events.length, 3);
    assert.equal(group.byBar.size, 1);
    assert.equal(group.byBar.get(at).at, at + 3600);
  }
});
test("Nearby labels prefer the active or strongest surge, with independent space above and below the chart", () => {
  const { rows, at, now } = spikeFixture();
  const { events } = chartSpikes(
    rows,
    3,
    3600,
    [{ time: at }, { time: at + 3600 }, { time: at + 7200 }],
    now,
  );
  assert.equal(labeledSpikes(events, 10, null).has(at), false);
  assert.equal(labeledSpikes(events, 10, at).has(at), true);
  assert.equal(labeledSpikes(events, 10, at).size, 2);
  assert.equal(labeledSpikes(events, 40, null).size, 3);
});

test("Spike threshold is inclusive and uses the 24 preceding hours only", () => {
  const m = mergeHours([
    ...Array.from({ length: 24 }, (_, i) => row(24 - i)),
    row(0, 300),
  ]);
  assert.deepEqual(surgeAt(m, end, 3), {
    item: row(0, 300),
    avg: 100,
    ratio: 3,
    hit: true,
  });
  assert.equal(surgeAt(m, end, 5).hit, false);
  m.delete(end - 24 * hour);
  assert.equal(surgeAt(m, end, 2), null);
  assert.equal(
    surgeAt(
      mergeHours(
        Array.from({ length: 25 }, (_, i) => row(24 - i, i === 24 ? 1 : 0)),
      ),
      end,
      2,
    ),
    null,
  );
});

test("Coinbase closing prices align with bucket starts and exclude the open candle", () => {
  const candle = [end / 1000, 20, 40, 26, 35, 10];
  const previous = [end / 1000 - 3600, 20, 40, 26, 34, 10];
  assert.deepEqual(parsePrices([candle, previous], end), {
    byHour: { [end - hour]: 34 },
    last: end - hour,
  });
  assert.equal(parsePrices([candle], end + hour).byHour[end], 35);
  assert.throws(
    () => parsePrices([[...previous.slice(0, 4), 0]], end),
    (e) => e === "schema",
  );
  assert.throws(
    () => parsePrices([previous], end + 5 * hour),
    (e) => e === "delayed",
  );
});

test("KRW is a display conversion only and a bad or expired quote is rejected", () => {
  const quote = {
    result: "success",
    base_code: "USD",
    time_last_update_unix: end / 1000,
    time_next_update_unix: (end + 24 * hour) / 1000,
    rates: { KRW: 1400 },
  };
  const { rate } = parseFx(quote, end);
  assert.equal(amount(10.25, rate), "₩14,350");
  assert.equal(amount(10.25, null, 2), "$10.25");
  assert.equal(compact(1000000, rate), "₩14억");
  assert.throws(
    () => parseFx({ ...quote, base_code: "EUR" }, end),
    (e) => e === "schema",
  );
  assert.throws(
    () => parseFx(quote, end + 73 * hour),
    (e) => e === "delayed",
  );
});

test("The KST collection calendar distinguishes unobserved dates from a known failure", () => {
  const day = "2026-12-13",
    first = "2026-12-11",
    at = "09:10";
  const due = Date.parse("2026-12-13T00:10:00Z");
  const state = (date, now, attempt, record) =>
    dayState(date, now, first, record, attempt, at);
  assert.equal(state("2026-12-10", end), "before");
  assert.equal(state(day, due - 1), "scheduled");
  assert.equal(state("2026-12-12", end), "missing");
  assert.equal(state(day, end, { state: "offline" }), "failed");
  assert.equal(
    state(day, end, {
      state: "pending",
      attemptedAt: new Date(end).toISOString(),
    }),
    "pending",
  );
  assert.equal(state(day, end, { state: "offline" }, { day }), "saved");
  assert.equal(nextRun(due - 1, day, at), "2026-12-13T00:10:00.000Z");
  assert.equal(nextRun(due, day, at), "2026-12-14T00:10:00.000Z");
});

test("Shared collection opens at 09:10 KST and closes at midnight", () => {
  const yesterday = "2026-12-13";
  const today = "2026-12-14";
  assert.equal(
    canCollect(Date.parse("2026-12-14T00:00:00Z"), yesterday),
    false,
  );
  assert.equal(canCollect(Date.parse("2026-12-14T00:09:59.999Z")), false);
  assert.equal(canCollect(Date.parse("2026-12-14T00:10:00Z"), yesterday), true);
  assert.equal(canCollect(Date.parse("2026-12-14T00:10:00Z"), today), false);
  assert.equal(
    canCollect(Date.parse("2026-12-14T14:59:59.999Z"), yesterday),
    true,
  );
  assert.equal(canCollect(Date.parse("2026-12-14T15:00:00Z"), today), false);
  assert.equal(canCollect(Date.parse("2026-12-15T00:10:00Z"), today), true);
});

test("KST midnight and a skipped date", () => {
  assert.equal(dayOf("2025-01-01T14:59:59Z"), "2025-01-01");
  assert.equal(dayOf("2025-01-01T15:00:00Z"), "2025-01-02");
  assert.equal(
    change({ ...day2.current, day: "2025-01-03" }, day1.history),
    null,
  );
});

for (const fault of ["timeout", "denied", "rate_limit", "offline", "schema"]) {
  test("Synthetic failure and retry: " + fault, () => {
    const result = simulate(fault, day1);
    assert.equal(result.status, "stale");
    assert.equal(result.error_code, fault);
    assert.deepEqual(result.current, day1.current);
    assert.deepEqual(result.history, day1.history);
    const ok = simulate("recover", result);
    assert.equal(ok.status, "fresh");
    assert.equal(ok.error_code, "none");
    assert.equal(ok.history.length, 2);
    assert.equal(
      change(ok.current, ok.history),
      ok.current.total - day1.current.total,
    );
    assert.deepEqual(simulate("recover", ok).history, ok.history);
    for (const denial of [401, 403]) {
      const failed = simulate(fault, ok, denial);
      assert.equal(failed.status, "stale");
      assert.equal(failed.error_code, fault);
      assert.equal(failed.current, ok.current);
      assert.equal(failed.history, ok.history);
      assert.deepEqual(failed.current.evidence, day2.current.evidence);
      assert.equal(failed.current.total, day2.current.total);
      assert.notEqual(failed.current.total, day1.current.total);
      const recovered = simulate("recover", failed);
      assert.deepEqual(recovered, day2);
      assert.deepEqual(simulate("reset", recovered), day1);
    }
  });
}
test("Sequential failures preserve the latest synthetic evidence and day count", () => {
  let state = simulate("reset");
  assert.equal(state.history.length, 1);
  assert.equal(state.current.queriedAt, "2025-01-01T05:02:00.000Z");
  for (const fault of [
    "timeout",
    "denied",
    "rate_limit",
    "offline",
    "schema",
  ]) {
    state = simulate(fault, state);
    assert.equal(state.error_code, fault);
    assert.deepEqual(state.current, day1.current);
  }
  state = simulate("recover", state);
  for (const fault of [
    "schema",
    "offline",
    "denied",
    "timeout",
    "rate_limit",
  ]) {
    state = simulate(fault, state);
    assert.equal(state.status, "stale");
    assert.equal(state.error_code, fault);
    assert.deepEqual(state.current, day2.current);
    assert.deepEqual(state.history, day2.history);
    state = simulate("recover", state);
    assert.deepEqual(state, day2);
  }
});
test("The simulation rejects external snapshots and mixed history without modifying them", () => {
  const external = structuredClone(day2);
  external.current.evidence.source = "xoomar.com";
  external.current.sourceUrl = "https://example.invalid/records";
  const mixed = structuredClone(day2);
  mixed.history[1].sourceUrl = "https://example.invalid/records";
  for (const source of [external, mixed]) {
    const before = structuredClone(source);
    const failure = simulate("offline", source);
    assert.deepEqual(failure.current, day1.current);
    assert.deepEqual(failure.history, day1.history);
    assert.deepEqual(simulate("recover", source), day2);
    assert.deepEqual(source, before);
  }
  assert.throws(() => normalize(day1.current.evidence, day1.current.queriedAt));
});
test("HTTP response mapping and malformed JSON", () => {
  assert.equal(problem(401), "denied");
  assert.equal(problem(403), "denied");
  assert.equal(problem(429), "rate_limit");
  assert.equal(problem(504), "timeout");
  assert.equal(problem(500), "upstream");
  assert.equal(classify(new SyntaxError()), "schema");
  assert.equal(report(null, [], "offline").status, "error");
});
test("Reject malformed, partial, non-BTC and gapped data, keep precision", () => {
  const s = day1.current;
  for (const edit of [
    (a) => a.data.pop(),
    (a) => (a.data[46].totalUsd = null),
    (a) => (a.data[44].hour = a.data[43].hour),
    (a) => (a.data[40].shortUsd = -1),
    (a) => (a.data[45].symbol = "ETHUSDT"),
    (a) => (a.data[46].longUsd += 3),
  ]) {
    const e = structuredClone(s.evidence);
    edit(e);
    assert.throws(
      () => normalize(e, s.queriedAt, true),
      (e) => e === "schema",
    );
  }
  assert.equal(
    sum([{ totalUsd: 0.2312 }, { totalUsd: 0.1024 }], "totalUsd"),
    3336,
  );
  assert.throws(
    () => normalize(s.evidence, s.queriedAt),
    (e) => e === "schema",
  );
});
test("Use production SQLite key and UPSERT with a synthetic clock", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("drizzle/0000_clean_caretaker.sql", "utf8"));
  const source = readFileSync("app/api/market/route.ts", "utf8");
  const query = source.match(/\x60(INSERT INTO observations[^\x60]+)\x60/)[1];
  const upsert = db.prepare(query);
  const save = (s) =>
    upsert.run(
      s.day,
      s.queriedAt,
      s.sourceAt,
      s.sourceUrl,
      s.unit,
      s.total,
      s.long,
      s.short,
      s.count,
      JSON.stringify(s.evidence),
    );
  for (const minute of ["00", "01", "02"]) {
    const e = structuredClone(day1.current.evidence);
    const bump = Number(minute);
    e.data[40].longUsd += bump;
    e.data[40].totalUsd += bump;
    save(normalize(e, "2025-01-01T05:" + minute + ":00.000Z", true));
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM observations").get().n,
      1,
    );
  }
  assert.equal(
    db.prepare("SELECT total FROM observations").get().total,
    day1.current.total + 20000,
  );
  save(day2.current);
  save(day2.current);
  assert.equal(db.prepare("SELECT count(*) AS n FROM observations").get().n, 2);
  db.close();
});
