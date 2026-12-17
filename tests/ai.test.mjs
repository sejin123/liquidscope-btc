import test from "node:test";
import assert from "node:assert/strict";
import {
  advance,
  begin,
  defaults,
  model,
  pause,
  replay,
  validPreferences,
} from "../lib/ai.ts";

const hour = 3600;
const base = Date.UTC(2026, 0, 1) / 1000;
const size = 24 * 64 + 20;
const rules = {
  tiers: [
    { id: 1, cap: 300000, mm: 0.0033, deduction: 0, max: 150 },
    { id: 2, cap: 2000000, mm: 0.005, deduction: 510, max: 100 },
  ],
  lot: 0.001,
  tick: 0.1,
  min: 0.001,
  minValue: 5,
  max: 1500,
  interval: 8 * hour * 1000,
  at: base * 1000,
};

function fixture(drift = 0.0015, wick = 0.0008, n = size) {
  const price = (i) =>
    Math.round(600000 * Math.exp((i - size) * drift + ((i % 2) * drift) / 12)) /
    10;
  const bars = Array.from({ length: n }, (_, i) => {
    const open = price(i);
    const close = price(i + 1);
    return {
      time: base + i * hour,
      open,
      close,
      high: Math.max(open, close) * (1 + wick),
      low: Math.min(open, close) * (1 - wick),
      volume: 30 + (i % 5),
    };
  });
  const end = base + n * hour;
  return {
    bars,
    marks: bars.map((b) => ({ ...b, volume: null })),
    rates: new Map(),
    end,
    opening: { time: end, price: price(n), mark: price(n) },
  };
}

function tick(h, price = h.opening.price) {
  return {
    at: (h.end + 123) * 1000,
    price,
    mark: price,
    index: price,
    funding: 0.0001,
    next: (h.end + hour) * 1000,
    oi: 1,
    single: false,
    change: 0,
  };
}

// Append one completed hour. Fills and liquidation use different price feeds.
function append(h, trade = {}, mark = {}, rate = 0) {
  const { time, price } = h.opening;
  const bar = { time, open: price, close: price, high: price, low: price };
  const b = { ...bar, ...trade, volume: 25 };
  const m = { ...bar, ...mark, volume: null };
  const rates = new Map(h.rates);
  if (rate) rates.set(time, rate);
  return {
    bars: [...h.bars, b],
    marks: [...h.marks, m],
    rates,
    end: time + hour,
    opening: { time: time + hour, price: b.close, mark: m.close },
  };
}
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + " vs " + b);

test("Paper account settings require a valid cent amount, leverage and mode", () => {
  assert.deepEqual(defaults, { seed: 1000, mode: "auto", leverage: 5 });
  for (const seed of [10, 10.01, 524329.82, 1000000]) {
    assert.equal(validPreferences({ seed, mode: "auto", leverage: 1 }), true);
    assert.equal(validPreferences({ seed, mode: "fixed", leverage: 20 }), true);
  }
  const h = fixture();
  for (const prefs of [
    null,
    [],
    {},
    "1000",
    { ...defaults, unsafe: true },
    { seed: 100, mode: "fixed" },
    ...[9.99, 10.001, 1000000.01, "40", Infinity, NaN].map((seed) => ({
      ...defaults,
      seed,
    })),
    ...[0, 21, 10.1, "1", NaN, Infinity].map((leverage) => ({
      ...defaults,
      leverage,
    })),
    ...["manual", "AUTO", 1, false].map((mode) => ({ ...defaults, mode })),
  ]) {
    assert.equal(validPreferences(prefs), false);
    assert.throws(() => begin(h, rules, tick(h), undefined, prefs));
    assert.throws(() => replay(h, rules, 1, prefs));
  }
});
test("Every auto cap is respected, with shared observations and per-account leverage", () => {
  const h = fixture(),
    predict = model(h);
  const baseline = predict(size);
  assert.equal(baseline.leverage, 5);
  for (let limit = 1; limit <= 20; limit++) {
    const prefs = { ...defaults, leverage: limit };
    const a = predict(size, prefs);
    assert.deepEqual(a, model(h, prefs)(size));
    assert.ok(a.leverage >= 1 && a.leverage <= limit);
    assert.equal(a.side, baseline.side);
    assert.equal(a.risk, baseline.risk);
  }
  const cap = { ...defaults, leverage: 20 };
  const calm = predict(size, cap);
  const volatile = model(fixture(0.0015, 0.0085), cap)(size);
  assert.ok(calm.leverage > 5 && volatile.leverage < calm.leverage);
  assert.deepEqual(predict(size), baseline);
});
test("Min and max clamp the per-account leverage without changing the directional signal", () => {
  for (const drift of [0.0015, -0.0015]) {
    const h = fixture(drift, 0.0085);
    const predict = model(h);
    for (let leverage = 1; leverage <= 20; leverage++) {
      const p = { ...defaults, leverage };
      const old = predict(size, p);
      assert.deepEqual(predict(size, { ...p, minLeverage: 1 }), old);
      for (let minLeverage = 1; minLeverage <= leverage; minLeverage++) {
        const next = predict(size, { ...p, minLeverage });
        assert.equal(next.leverage, Math.max(minLeverage, old.leverage));
        assert.equal(next.side, old.side);
        assert.equal(next.risk, old.risk);
      }
    }
  }
});
test("Replay, live entries and no-trade signals respect the automatic range", () => {
  const h = fixture(0.0015, 0.0085);
  const p = { ...defaults, minLeverage: 6, leverage: 10 };
  assert.ok(model(h, { ...defaults, leverage: 10 })(size).leverage < 6);
  const first = begin(h, rules, tick(h), undefined, p);
  assert.equal(first.active.p.leverage, 6);
  assert.ok(-first.active.p.pnlDown <= first.balance * 0.01);
  const past = replay(h, rules, 30, p);
  assert.ok(past.deals.length > 0);
  assert.ok(past.deals.every((t) => t.leverage >= 6 && t.leverage <= 10));
  const flat = fixture(0, 0);
  assert.equal(model(flat, p)(size).leverage, 0);
  assert.equal(begin(flat, rules, tick(flat), undefined, p).active, null);
});
test("Fixed leverage preserves adaptive stops, account risk and exchange order constraints", () => {
  const prefs = { seed: 2976.83, mode: "fixed", leverage: 20 };
  const h = fixture(),
    volatile = fixture(0.0015, 0.0085);
  for (const data of [h, volatile]) {
    const b = begin(data, rules, tick(data), undefined, prefs);
    assert.equal(b.balance, prefs.seed);
    assert.equal(b.active.p.leverage, 20);
    assert.ok(-b.active.p.pnlDown <= b.balance * 0.01);
    assert.ok(b.active.p.cost <= b.balance * 0.6);
    assert.equal(b.active.p.unprotected, false);
  }
  assert.ok(model(h, prefs)(size).loss < model(volatile, prefs)(size).loss);
  const small = begin(h, rules, tick(h), undefined, { ...prefs, seed: 10 });
  assert.equal(small.active, null);
  assert.equal(small.balance, 10);
  const limited = {
    ...rules,
    tiers: rules.tiers.map((t) => ({ ...t, max: 10 })),
  };
  assert.equal(begin(h, limited, tick(h), undefined, prefs).active, null);
  assert.equal(model(fixture(0), prefs)(size).side, null);
});
test("Custom replay reconciles to its own seed and stays separate from the live account", () => {
  const prefs = { seed: 2345.67, mode: "fixed", leverage: 13 };
  const h = fixture();
  const past = replay(h, rules, 7, prefs),
    live = begin(h, rules, tick(h), undefined, prefs);
  assert.ok(past.deals.length > 1);
  assert.ok(past.deals.every((d) => d.leverage === 13));
  approx(
    past.balance,
    past.deals.reduce((v, d) => v + d.pnl, prefs.seed),
  );
  assert.equal(live.balance, prefs.seed);
  assert.equal(live.deals.length, 0);
  prefs.leverage = 2;
  assert.equal(past.prefs.leverage, 13);
  assert.equal(live.prefs.leverage, 13);
});
test("Server catch-up and restart preserve existing positions, applying new leverage only after exit", () => {
  const prefs = { seed: 3400, mode: "fixed", leverage: 3 };
  const h = fixture(),
    initial = begin(h, rules, tick(h), undefined, prefs);
  const higher = { ...initial, prefs: { ...prefs, leverage: 11 } };
  const same = begin(h, rules, tick(h), pause(higher));
  assert.equal(same.active.p.leverage, 3);
  assert.equal(same.prefs.leverage, 11);
  const next = fixture(0.0015, 0.0008, size + 12);
  const predict = model(next);
  const b1 = advance(next, rules, initial, predict);
  const b2 = advance(next, rules, JSON.parse(JSON.stringify(same)), predict);
  assert.equal(b2.deals[0].leverage, 3);
  assert.equal(b2.deals[1].leverage, 11);
  assert.equal(b2.active.p.leverage, 11);
  assert.equal(b1.active.p.leverage, 3);
  assert.deepEqual(advance(next, rules, b2, predict), b2);
});

test("Past decisions exclude the entry candle and all future labels", () => {
  const i = 1000;
  const prefix = fixture(0.0015, 0.0008, i);
  const h = fixture();
  const expected = model(prefix)(i);
  assert.equal(expected.side, "long");
  assert.deepEqual(model(h)(i), expected);
  const opposite = fixture(-0.0015, 0.02);
  h.bars.splice(i, size - i, ...opposite.bars.slice(i));
  h.marks.splice(i, size - i, ...opposite.marks.slice(i));
  h.rates.set(h.bars[i].time, -0.05);
  assert.deepEqual(model(h)(i), expected);
});

test("Directional signals respect risk bounds and reduce leverage in volatile markets", () => {
  for (const [side, drift] of [
    ["long", 0.0015],
    ["short", -0.0015],
  ]) {
    const calm = model(fixture(drift))(size);
    const volatile = model(fixture(drift, 0.0085))(size);
    assert.equal(calm.side, side);
    assert.ok(calm.up + calm.down <= 40);
    assert.ok(side === "long" ? calm.up > calm.down : calm.down > calm.up);
    assert.ok(calm.risk > 0 && calm.risk <= 1);
    assert.ok(volatile.atr > calm.atr);
    assert.ok(volatile.risk < calm.risk);
    assert.ok(volatile.leverage < calm.leverage);
    assert.ok(volatile.leverage >= 1 && calm.leverage <= 5);
  }
});

test("Extreme volatility abstains and stale or gapped input cannot open a position", () => {
  const h = fixture(0.0015, 0.015);
  assert.equal(model(h)(size).side, null);
  assert.throws(() => model(h)(747));
  assert.throws(() => begin(h, rules, { ...tick(h), at: h.end * 1000 - 1 }));
  h.marks[900].time -= hour;
  assert.throws(() => begin(h, rules, tick(h)));
});

test("A market with no directional edge stays flat even with nonzero candle ranges", () => {
  const h = fixture(0);
  const signal = model(h)(size);
  assert.equal(signal.side, null);
  assert.ok(signal.reason.length > 0);
  const book = begin(h, rules, tick(h));
  assert.equal(book.active, null);
  assert.equal(book.deals.length, 0);
  assert.equal(book.balance, 1000);
});

test("Thirty-day replay starts after training and records round-trip costs exactly once", () => {
  const h = fixture();
  const book = replay(h, rules, 30);
  assert.equal(book.active, null);
  assert.ok(book.deals.length > 1);
  let balance = 1000;
  for (const d of book.deals) {
    assert.ok(d.start >= h.end - 30 * 24 * hour && d.end <= h.end);
    assert.equal(d.side, "long");
    assert.ok(d.qty >= rules.min);
    approx(d.fees, (d.entry + d.exit) * d.qty * 0.00055);
    approx(d.pnl, (d.exit - d.entry) * d.qty - d.fees - d.funding);
    balance += d.pnl;
  }
  approx(book.balance, balance);
});

test("Mid-hour start uses tick price and ignores earlier intrabar extremes", () => {
  const h = fixture();
  const live = tick(h, 60010.5);
  const book = begin(h, rules, live);
  const { p } = book.active;
  assert.equal(p.entry, live.price);
  assert.ok(p.cost <= 1000 && -p.pnlDown <= 10 + 1e-7);
  const extremes = { low: 100, high: 120000 };
  const next = advance(append(h, extremes, extremes), rules, book);
  assert.equal(next.deals.length, 0);
  assert.equal(next.active.start, book.active.start);
  assert.equal(next.cursor, h.end + hour);
});

test("Paused bot protects the open position, charges signed funding, and prioritizes a stop over a target", () => {
  for (const drift of [0.0015, -0.0015]) {
    const h = fixture(drift);
    const paused = pause(begin(h, rules, tick(h)));
    assert.equal(paused.running, false);
    const { p } = paused.active;
    const sign = p.side === "long" ? 1 : -1;
    const next = append(h, {}, {}, 0.01);
    const collision = {
      low: Math.min(p.stop, p.profit) - 1,
      high: Math.max(p.stop, p.profit) + 1,
    };
    const after = append(append(next, collision, {}, 0.0001));
    const result = advance(after, rules, paused);
    assert.equal(result.running, false);
    assert.equal(result.active, null);
    assert.equal(result.deals.length, 1);
    const [d] = result.deals;
    assert.equal(d.reason, "손절");
    approx(d.exit, p.stop);
    approx(d.funding, sign * p.quantity * next.opening.mark * 0.0001);
    approx(d.pnl, sign * (d.exit - d.entry) * d.qty - d.fees - d.funding);
    approx(result.balance, 1000 + d.pnl);
  }
});

test("Mark-price liquidation takes priority over trade-price exits", () => {
  const h = fixture(-0.0015);
  const book = pause(begin(h, rules, tick(h)));
  const { p } = book.active;
  const full = append(
    append(h),
    { high: p.stop + 1, low: p.profit - 1 },
    { high: p.liquidation + 1 },
  );
  const result = advance(full, rules, book);
  assert.equal(result.deals[0].reason, "청산");
  assert.equal(result.active, null);
  assert.ok(result.balance < 1000);
});

test("Reopening after missed hours matches stepwise trading and repeated refresh is idempotent", () => {
  const h = fixture();
  const start = begin(h, rules, tick(h));
  let stepwise = structuredClone(start);
  let newer;
  for (let k = 1; k <= 12; k++) {
    newer = fixture(0.0015, 0.0008, size + k);
    stepwise = advance(newer, rules, stepwise);
  }
  const caughtUp = advance(newer, rules, JSON.parse(JSON.stringify(start)));
  assert.equal(caughtUp.cursor, newer.end);
  assert.ok(caughtUp.deals.length > 0);
  assert.deepEqual(caughtUp.deals, stepwise.deals);
  assert.deepEqual(caughtUp.active, stepwise.active);
  approx(caughtUp.balance, stepwise.balance);
  const saved = JSON.parse(JSON.stringify(caughtUp));
  const refreshed = advance(newer, rules, structuredClone(saved));
  assert.deepEqual(refreshed, saved);
});

test("Reload on a funding boundary charges an existing position only once, never a new fill", () => {
  const h = fixture();
  const next = append(h);
  next.rates.set(next.end, 0.00012);
  const live = advance(next, rules, begin(h, rules, tick(h)));
  const p = live.active.p;
  approx(live.active.paid, p.quantity * next.opening.mark * 0.00012);
  const restart = begin(
    next,
    rules,
    tick(next),
    pause(JSON.parse(JSON.stringify(live))),
  );
  approx(restart.active.paid, live.active.paid);
  assert.equal(restart.active.start, live.active.start);
  assert.equal(
    restart.events.filter((e) => e.title.endsWith("× 진입")).length,
    1,
  );
  assert.equal(begin(next, rules, tick(next)).active.paid, 0);
});
test("Historical paging isolates the new open, rejects delayed settlement and leaves normal replay unchanged", async (t) => {
  const { history } = await import("../lib/derivatives.ts");
  const now = (base + 123) * 1000;
  t.mock.method(Date, "now", () => now);
  let delayed = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url),
      limit = Number(u.searchParams.get("limit"));
    const end = Number(
      u.searchParams.get("end") ?? u.searchParams.get("endTime"),
    );
    const list = Array.from({ length: limit }, (_, i) => {
      if (u.pathname.endsWith("/funding/history")) {
        const n = Math.floor(end / rules.interval) - i - (delayed ? 1 : 0);
        return {
          symbol: "BTCUSDT",
          fundingRateTimestamp: n * rules.interval,
          fundingRate: "0.000123",
        };
      }
      const time = (Math.floor(end / 3600000) - i) * 3600000;
      const price = u.pathname.endsWith("/mark-price-kline") ? 50020 : 50000;
      return [
        time,
        price,
        time === base * 1000 ? 100000 : 50100,
        49900,
        50000,
        50,
      ];
    });
    return Response.json({ retCode: 0, result: { list }, time: now });
  });
  const sig = new AbortController().signal;
  const h = await history(sig, 62, rules.interval, true);
  const old = await history(sig, 62, rules.interval);
  assert.deepEqual(h.opening, { time: base, price: 50000, mark: 50020 });
  assert.equal(h.bars.length, 62 * 24 + 20);
  assert.deepEqual(h.bars, old.bars);
  assert.deepEqual(h.marks, old.marks);
  assert.equal(h.bars.at(-1).time, base - hour);
  assert.equal(h.rates.get(base), 0.000123);
  assert.equal(old.rates.has(base), false);
  delayed = true;
  await assert.rejects(history(sig, 62, rules.interval, true));
});

test("The nearest handle uses fractional distance and a midpoint tie selects the minimum", async () => {
  const { nearestBound } = await import("../lib/leverageRange.ts");
  assert.equal(nearestBound(3, 11, 1), "min");
  assert.equal(nearestBound(3, 11, 6.99), "min");
  assert.equal(nearestBound(3, 11, 7), "min");
  assert.equal(nearestBound(3, 11, 7.01), "max");
  assert.equal(nearestBound(3, 11, 20), "max");
  assert.equal(nearestBound(1, 20, 10.5), "min");
});

test("Coincident leverage handles can move apart in either direction", async () => {
  const { nearestBound, moveBound } = await import("../lib/leverageRange.ts");
  assert.equal(nearestBound(8, 8, 7.99), "min");
  assert.equal(nearestBound(8, 8, 8), "min");
  assert.equal(nearestBound(8, 8, 8.01), "max");
  assert.deepEqual(moveBound(8, 8, "min", 5.49), [5, 8]);
  assert.deepEqual(moveBound(8, 8, "max", 10.5), [8, 11]);
  assert.deepEqual(moveBound(8, 8, "min", 9), [8, 8]);
  assert.deepEqual(moveBound(8, 8, "max", 7), [8, 8]);
});

test("Dragging rounds and clamps only the moving leverage bound without crossing", async () => {
  const { moveBound } = await import("../lib/leverageRange.ts");
  assert.deepEqual(moveBound(4, 12, "min", -10), [1, 12]);
  assert.deepEqual(moveBound(4, 12, "max", 30), [4, 20]);
  assert.deepEqual(moveBound(4, 12, "min", 6.5), [7, 12]);
  assert.deepEqual(moveBound(4, 12, "max", 9.49), [4, 9]);
  assert.deepEqual(moveBound(4, 12, "min", 17), [12, 12]);
  assert.deepEqual(moveBound(4, 12, "max", 2), [4, 4]);
  for (const raw of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(moveBound(4, 12, "min", raw), [4, 12]);
    assert.deepEqual(moveBound(4, 12, "max", raw), [4, 12]);
  }
});

test("All 20 leverage labels have equal spacing and map back to their exact drag stops", async () => {
  const { leverageTicks, leveragePercent, leverageAt } = await import(
    "../lib/leverageRange.ts"
  );
  assert.equal(leverageTicks.length, 20);
  assert.equal(leveragePercent(1), 0);
  assert.equal(leveragePercent(20), 100);
  for (const [i, value] of leverageTicks.entries()) {
    assert.equal(value, i + 1);
    const pos = leveragePercent(value);
    if (i > 0) approx(pos - leveragePercent(value - 1), 100 / 19);
    approx(leverageAt(pos / 100), value);
  }
});

// Keep the review signal independent of the market path under test.
function reviewSignal(direction, support = 28, edge = 0.3) {
  return {
    side: direction > 0 ? "long" : direction < 0 ? "short" : null,
    atr: 0.6,
    up: direction > 0 ? support : direction < 0 ? 40 - support : 20,
    down: direction < 0 ? support : direction > 0 ? 40 - support : 20,
    edge: direction * edge,
    leverage: direction ? 3 : 0,
    risk: direction ? 0.6 : 0,
    loss: direction ? 2.5 : 0,
    profit: direction ? 4 : 0,
    reason: "Synthetic hourly review",
  };
}

function reviewHour(h, price, rate = 0, mark = price) {
  function candle(open, close) {
    return {
      open,
      close,
      high: Math.max(open, close),
      low: Math.min(open, close),
    };
  }
  const next = append(
    h,
    candle(h.opening.price, price),
    candle(h.opening.mark, mark),
  );
  if (rate) next.rates.set(next.end, rate);
  return next;
}

function setClosedH4(h, direction) {
  assert.equal(h.end % (4 * hour), 0);
  // Change the open of the completed UTC bucket without changing the recent
  // closes from which the one- and three-hour trends will be measured.
  const open = h.bars.at(-1).close - direction * 500;
  const first = h.bars.at(-4),
    previous = h.bars.at(-5);
  first.open = previous.close = open;
  for (const candle of [previous, first]) {
    candle.high = Math.max(candle.high, open);
    candle.low = Math.min(candle.low, open);
  }
}

test("An opposite signal closes both directions, reversing only with support, edge and both prior slopes", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    setClosedH4(h, -s);
    const book = begin(h, rules, tick(h));
    const { entry, quantity } = book.active.p;
    const confirmed = reviewHour(h, entry - s * 350, 0.00012);
    const inverse = reviewSignal(-s);
    const reversed = advance(confirmed, rules, book, () => inverse);
    const [deal] = reversed.deals;
    assert.equal(deal.reason, "반전 종료");
    assert.equal(deal.exit, confirmed.opening.price);
    assert.equal(deal.end, confirmed.end);
    approx(deal.funding, s * quantity * confirmed.opening.mark * 0.00012);
    assert.equal(reversed.active.p.side, inverse.side);
    assert.equal(reversed.active.start, confirmed.end);
    assert.equal(reversed.active.p.entry, deal.exit);
    assert.equal(reversed.active.paid, 0);
    // Three hours favor reversal, but the last closed hour pulled back.
    const pullback = reviewHour(structuredClone(h), entry - s * 350);
    const last = pullback.bars.at(-1),
      prev = pullback.bars.at(-2);
    last.open = prev.close = entry - s * 400;
    for (const candle of [prev, last]) {
      candle.high = Math.max(candle.high, candle.open, candle.close);
      candle.low = Math.min(candle.low, candle.open, candle.close);
    }
    for (const [next, signal] of [
      [confirmed, reviewSignal(-s, 27)],
      [confirmed, reviewSignal(-s, 28, 0.29)],
      [pullback, inverse],
      // Last hour turned, but the three-hour trend still favors the open side.
      [reviewHour(h, entry - s * 80), inverse],
    ]) {
      const flat = advance(next, rules, book, () => signal);
      assert.equal(flat.deals[0].reason, "전략 종료");
      assert.equal(flat.deals[0].exit, next.opening.price);
      assert.equal(flat.active, null);
    }
    const paused = advance(confirmed, rules, pause(book), () => inverse);
    assert.equal(paused.running, false);
    assert.equal(paused.active, null);
  }
});

test("Only the last completed UTC four-hour bucket can authorize a reversal", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const { entry } = book.active.p;
    const inverse = () => reviewSignal(-s);
    // At H4 + 1h both shorter slopes and the unfinished bucket favor reversing.
    const partial = reviewHour(h, entry - s * 350);
    assert.equal(partial.end % (4 * hour), hour);
    const blocked = advance(partial, rules, book, inverse);
    assert.equal(blocked.deals[0].reason, "전략 종료");
    assert.match(
      blocked.deals[0].reviews[0].message,
      /4시간봉이 신호와 일치하지 않습니다/,
    );
    assert.equal(blocked.active, null);
    const hourly = advance(partial, rules, book, inverse, "hourly");
    assert.equal(hourly.deals[0].reason, "반전 종료");
    assert.equal(hourly.active.p.side, inverse().side);

    // Catching up after the bucket eventually closes in either direction must
    // give exactly the same earlier decision as the one-hour prefix did.
    for (const confirms of [true, false]) {
      const aligned = structuredClone(h);
      setClosedH4(aligned, confirms ? -s : s);
      const prefix = reviewHour(aligned, entry - s * 350);
      const expected = advance(prefix, rules, book, inverse).deals[0];
      assert.equal(expected.reason, confirms ? "반전 종료" : "전략 종료");
      let future = prefix;
      for (let i = 0; i < 3; i++)
        future = reviewHour(future, entry + (confirms ? s : -s) * 250);
      assert.equal(future.end % (4 * hour), 0);
      const replayed = advance(future, rules, book, inverse);
      assert.deepEqual(replayed.deals[0], expected);
    }
  }
});

test("Hourly reviews are causal, preserve the old order levels and never loosen either side's stop", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const before = structuredClone(book);
    const { entry, stop, profit } = book.active.p;
    const first = reviewHour(h, entry + s * 420);
    const second = reviewHour(first, entry + s * 460);
    const predict = (i, prefs) => {
      assert.deepEqual(prefs, book.prefs);
      assert.ok(i === first.bars.length || i === second.bars.length);
      const signal = reviewSignal(s);
      return i === first.bars.length ? signal : { ...signal, atr: 2, loss: 10 };
    };
    const one = advance(first, rules, book, predict);
    const two = advance(second, rules, book, predict);
    assert.deepEqual(book, before);
    const a = one.active,
      b = two.active;
    assert.equal(a.initialStop, stop);
    assert.equal(a.initialProfit, profit);
    assert.ok(s * (a.p.stop - stop) >= 0);
    assert.ok(s * (b.p.stop - a.p.stop) >= 0);
    assert.equal(a.reviews.length, 1);
    assert.equal(a.reviews[0].at, first.end);
    assert.equal(a.reviews[0].stop, a.p.stop);
    assert.equal(a.reviews[0].profit, a.p.profit);
    assert.deepEqual(
      b.reviews.find((r) => r.at === first.end),
      a.reviews[0],
    );
    assert.deepEqual(advance(second, rules, one, predict), two);
    // Change the next candle to hit both existing levels before its review.
    const collision = append(first, {
      low: Math.min(a.p.stop, a.p.profit) - 1,
      high: Math.max(a.p.stop, a.p.profit) + 1,
    });
    const hit = advance(collision, rules, book, (i) =>
      i === first.bars.length ? reviewSignal(s) : reviewSignal(-s),
    );
    assert.equal(hit.deals[0].reason, "보호 종료");
    assert.equal(hit.deals[0].exit, a.p.stop);
    assert.deepEqual(
      hit.deals[0].reviews.find((r) => r.at === first.end),
      a.reviews[0],
    );
  }
});

test("Partial profit and final exit reconcile original quantity, both fees and signed funding exactly once", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const { entry, quantity, fee } = book.active.p;
    const first = reviewHour(h, entry + s * 420, 0.0002, entry + s * 425);
    const second = reviewHour(first, entry + s * 480, -0.0001, entry + s * 490);
    const quiet = () => reviewSignal(0);
    const one = advance(first, rules, book, quiet);
    const part = one.active.partial;
    const qty = Math.floor(quantity / rules.lot / 2) * rules.lot;
    const remaining = quantity - qty;
    assert.equal(part.at, first.end);
    assert.equal(part.price, first.opening.price);
    approx(part.qty, qty);
    approx(one.active.p.quantity, remaining);
    approx(part.fees, fee * (entry + part.price) * qty);
    const cost = s * first.opening.mark * 0.0002;
    approx(part.funding, cost * qty);
    approx(one.active.paid, cost * remaining);
    approx(part.pnl, s * (part.price - entry) * qty - part.fees - part.funding);
    approx(one.balance, book.balance + part.pnl);
    assert.equal(one.deals.length, 0);
    const saved = JSON.parse(JSON.stringify(one));
    assert.deepEqual(advance(first, rules, saved, quiet), one);
    const done = advance(second, rules, saved, quiet);
    assert.equal(done.active, null);
    assert.equal(done.deals.length, 1);
    const [d] = done.deals;
    assert.deepEqual(d.partial, part);
    approx(d.qty, quantity);
    assert.equal(d.exit, second.opening.price);
    approx(d.fees, part.fees + fee * (entry + d.exit) * remaining);
    approx(
      d.funding,
      cost * quantity - s * second.opening.mark * 0.0001 * remaining,
    );
    const gross =
      s * ((part.price - entry) * qty + (d.exit - entry) * remaining);
    approx(d.pnl, gross - d.fees - d.funding);
    approx(done.balance, book.balance + d.pnl);
    assert.deepEqual(advance(second, rules, book, quiet), done);
  }
});

test("Partial exits require net profit and two executable lots, and cannot repeat after a signal recovers", () => {
  const h = fixture(0.0015, 0.003);
  const book = begin(h, rules, tick(h));
  const { entry, pnlDown, quantity, fee } = book.active.p;
  const quiet = () => reviewSignal(0);
  const halfRisk = -pnlDown / quantity / 2;
  assert.ok(325 > halfRisk && 325 - (2 * entry + 325) * fee < halfRisk);
  const below = advance(reviewHour(h, entry + 325), rules, book, quiet);
  assert.ok(!below.active.partial);
  const first = reviewHour(h, entry + 420);
  for (const spec of [
    { ...rules, min: 0.006 },
    { ...rules, minValue: 370 },
  ]) {
    const blocked = advance(first, spec, book, quiet);
    assert.ok(!blocked.active.partial);
    assert.equal(blocked.active.p.quantity, quantity);
    assert.equal(blocked.balance, book.balance);
  }
  const partial = advance(first, rules, book, quiet);
  assert.ok(partial.active.partial);
  const second = reviewHour(first, entry + 470);
  const held = advance(second, rules, partial, () => reviewSignal(1));
  const third = reviewHour(second, entry + 510);
  const again = advance(third, rules, held, quiet);
  assert.deepEqual(again.active.partial, partial.active.partial);
  assert.equal(again.active.p.quantity, partial.active.p.quantity);
  assert.equal(again.balance, partial.balance);
});

test("Legacy open positions can be reviewed and still expire after four candles", () => {
  const h = fixture(0.0015, 0.003);
  const book = begin(h, rules, tick(h));
  const { p, start, paid, signal } = book.active;
  const legacy = { ...book, active: { p, start, paid, signal } };
  let next = h;
  for (let i = 1; i <= 4; i++) next = reviewHour(next, p.entry + i * 30);
  const updated = advance(next, rules, legacy, () => reviewSignal(1));
  const [d] = updated.deals;
  assert.equal(d.reason, "시간 종료");
  assert.equal(d.end, h.end + 4 * hour);
  assert.equal(d.initialStop, p.stop);
  assert.equal(d.initialProfit, p.profit);
  assert.equal(d.qty, p.quantity);
  assert.ok(d.reviews.length >= 3);
  approx(updated.balance, book.balance + d.pnl);
});

test("A confirmed continuation extends the target only once after protection, then trails either side", () => {
  for (const side of [1, -1]) {
    const h = fixture(side * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const { entry, profit, stop } = book.active.p;
    const first = reviewHour(h, entry + side * 610);
    const second = reviewHour(first, entry + side * 760);
    const strong = () => reviewSignal(side, 40, 0.8);
    const one = advance(first, rules, book, strong).active;
    assert.match(one.reviews[0].title, /목표 확대/);
    assert.ok(side * (one.p.stop - entry) > 0);
    assert.ok(side * (one.p.profit - profit) > 0);
    const two = advance(second, rules, book, strong).active;
    assert.equal(
      two.reviews.filter((r) => r.title.includes("목표 확대")).length,
      1,
    );
    assert.equal(two.p.profit, one.p.profit);
    assert.ok(side * (two.p.stop - one.p.stop) > 0);
    assert.equal(two.partial, undefined);
    const original = advance(second, rules, book, strong, "initial").active;
    assert.equal(original.p.profit, profit);
    assert.equal(original.p.stop, stop);
    assert.equal(original.reviews, undefined);
  }
});

test("A conflicting closed four-hour candle prevents extending both targets but never prevents tightening a stop", () => {
  for (const side of [1, -1]) {
    const h = fixture(side * 0.0015, 0.003);
    const before = begin(h, rules, tick(h));
    const { entry, profit, stop } = before.active.p;
    setClosedH4(h, -side);
    const first = reviewHour(h, entry + side * 610);
    const strong = () => reviewSignal(side, 40, 0.8);
    const filtered = advance(first, rules, before, strong).active;
    const simple = advance(first, rules, before, strong, "hourly").active;
    assert.match(
      filtered.reviews[0].message,
      /4시간봉이 신호와 일치하지 않습니다/,
    );
    assert.equal(filtered.p.profit, profit);
    assert.notEqual(simple.p.profit, profit);
    assert.ok(side * (filtered.p.stop - stop) > 0);
    assert.equal(filtered.p.stop, simple.p.stop);
  }
});
test("A price gap through a prior stop executes at the open before a new prediction", () => {
  for (const side of [1, -1]) {
    const h = fixture(side * 0.0015, 0.003);
    const before = begin(h, rules, tick(h));
    const { entry, stop } = before.active.p;
    const first = reviewHour(h, entry);
    first.opening.price = stop - side * 70;
    const after = advance(first, rules, before, () =>
      assert.fail("review after gap"),
    );
    assert.equal(after.active, null);
    assert.equal(after.deals[0].reason, "손절");
    assert.equal(after.deals[0].exit, first.opening.price);
    assert.equal(after.deals[0].exitAtOpen, true);
    assert.equal(after.deals[0].end, first.end);
  }
});

// Turn the last 250 fixture hours into completed quarters. Offsets are the
// following quarter closes relative to the original hourly opening price.
function quarterPath(h, offsets) {
  const step = hour / 4;
  const bars = h.bars.slice(-250).flatMap((b) =>
    [0, 1, 2, 3].map((j) => {
      const open = b.open + ((b.close - b.open) * j) / 4;
      const close = b.open + ((b.close - b.open) * (j + 1)) / 4;
      return {
        time: b.time + j * step,
        open,
        close,
        high: j === 3 ? b.high : Math.max(open, close),
        low: j === 0 ? b.low : Math.min(open, close),
        volume: b.volume / 4,
      };
    }),
  );
  let data = h;
  for (const offset of offsets) {
    const prev = bars.at(-1);
    const open = prev.close,
      close = h.opening.price + offset;
    bars.push({
      time: prev.time + step,
      open,
      close,
      high: Math.max(open, close),
      low: Math.min(open, close),
      volume: 10,
    });
    if (bars.length % 4 === 0) {
      const group = bars.slice(-4);
      const candle = {
        open: group[0].open,
        close,
        high: Math.max(...group.map((b) => b.high)),
        low: Math.min(...group.map((b) => b.low)),
      };
      data = append(data, candle, candle);
    }
  }
  const end = h.end + offsets.length * step;
  const price = bars.at(-1).close;
  return {
    ...data,
    quarters: {
      bars,
      marks: bars.map((b) => ({ ...b, volume: null })),
      end,
      opening: { time: end, price, mark: price },
    },
  };
}

test("Adverse quarter shocks exit either side inside the old stop; favorable shocks protect a net quarter-risk gain", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const { entry, stop, profit, quantity, pnlDown, fee } = book.active.p;
    const signal = () => reviewSignal(s);
    const run = (delta) =>
      advance(quarterPath(h, [delta]), rules, book, signal, "quarter", signal);
    assert.ok(300 < Math.abs(stop - entry) && 300 < Math.abs(profit - entry));
    assert.ok(run(-s * 260).active);
    const adverse = run(-s * 300);
    assert.equal(adverse.active, null);
    assert.equal(adverse.deals[0].reason, "급변 종료");
    assert.equal(adverse.deals[0].exit, entry - s * 300);
    assert.equal(adverse.deals[0].end, h.end + 900);
    assert.equal(adverse.deals[0].exitAtOpen, true);
    const r = -pnlDown / quantity;
    const gain = 300 - fee * (2 * entry + s * 300);
    assert.ok(gain >= 0.25 * r && gain < 0.5 * r);
    assert.equal(run(s * 260).active.p.stop, stop);
    const favorable = run(s * 300).active;
    assert.equal(favorable.p.profit, profit);
    assert.equal(favorable.p.quantity, quantity);
    assert.ok(
      s * (favorable.p.stop - entry) >= fee * (entry + favorable.p.stop) - 1e-8,
    );
    assert.match(favorable.reviews[0].title, /수익 보호/);
  }
});

test("A favorable quarter shock below 0.25R after fees cannot tighten the stop", () => {
  const h = fixture(0.0015, 0.005);
  const book = begin(h, rules, tick(h)),
    p = book.active.p;
  const min = -p.pnlDown / p.quantity / 4;
  assert.ok(275 > min && 275 - p.fee * (2 * p.entry + 275) < min);
  const signal = () => reviewSignal(1);
  const result = advance(
    quarterPath(h, [275]),
    rules,
    book,
    signal,
    "quarter",
    signal,
  );
  assert.equal(result.active.p.stop, p.stop);
  assert.equal(result.active.partial, undefined);
});

test("Only consecutive opposite quarter signals close a position; a recovery resets the count", () => {
  for (const s of [1, -1]) {
    const h = fixture(s * 0.0015, 0.003);
    const book = begin(h, rules, tick(h));
    const run = (path) =>
      advance(
        quarterPath(
          h,
          path.map(() => 0),
        ),
        rules,
        book,
        () => reviewSignal(s),
        "quarter",
        (k) => reviewSignal(path[k - 1001]),
      );
    const closed = run([-s, -s]);
    assert.equal(closed.active, null);
    assert.equal(closed.deals[0].reason, "단기 종료");
    assert.equal(closed.deals[0].end, h.end + 1800);
    const recovered = run([-s, s, -s]);
    assert.equal(recovered.deals.length, 0);
    assert.equal(recovered.active.p.side, book.active.p.side);
    assert.equal(recovered.active.opposed, 1);
    assert.equal(run([-s, s, -s, -s]).deals[0].end, h.end + hour);
  }
});

test("Quarter catch-up uses only closed bars and counts the hourly neutral signal exactly once per hour", () => {
  const h = fixture(0.0015, 0.003);
  const book = begin(h, rules, tick(h));
  const path = [10, 20, 30, 40, 50, 60, 70, 80];
  const run = (prices, prior = book) =>
    advance(
      quarterPath(h, prices),
      rules,
      prior,
      (i) => reviewSignal(i === size ? 1 : 0),
      "quarter",
      () => reviewSignal(1),
    );
  let stepwise = book;
  for (let j = 1; j <= path.length; j++) {
    const prefix = path.slice(0, j);
    stepwise = run(prefix, stepwise);
    assert.deepEqual(run(prefix), stepwise);
    if (j < 8) assert.equal(stepwise.active.neutral, j < 4 ? 0 : 1);
  }
  assert.equal(stepwise.deals[0].reason, "전략 종료");
  assert.equal(stepwise.deals[0].end, h.end + 2 * hour);
  const early = run(path.slice(0, 3));
  const shocked = run([10, 20, 30, -370]);
  assert.equal(shocked.deals[0].reason, "급변 종료");
  assert.deepEqual(shocked.deals[0].reviews.slice(0, 3), early.active.reviews);
});

test("A partial quarter ignores pre-entry shock, target, stop and mark-price extremes", () => {
  const h = fixture(0.0015, 0.003);
  const book = begin(h, rules, tick(h, h.opening.price - 350));
  const first = quarterPath(h, [-360]);
  for (const bars of [first.quarters.bars, first.quarters.marks]) {
    bars.at(-1).low = 100;
    bars.at(-1).high = 120000;
  }
  const keep = () => reviewSignal(1);
  const after = advance(first, rules, book, keep, "quarter", keep);
  assert.equal(after.deals.length, 0);
  assert.equal(after.active.start, book.active.start);
  assert.equal(after.active.p.stop, book.active.p.stop);
  assert.equal(after.active.reviews[0].at, h.end + 900);
});
