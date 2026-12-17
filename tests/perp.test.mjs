import test from "node:test";
import assert from "node:assert/strict";
import {
  crossed,
  liquidationPrice,
  position,
  net,
  initial,
  validate,
  backtest,
} from "../lib/perp.ts";
import { accrued, indicators, readBars, unwrap } from "../lib/derivatives.ts";
const specs = {
  tiers: [
    { id: 1, cap: 300000, mm: 0.0033, deduction: 0, max: 150 },
    { id: 2, cap: 2e6, mm: 0.005, deduction: 510, max: 100 },
  ],
  lot: 0.001,
  tick: 0.1,
  min: 0.001,
  minValue: 5,
  max: 1500,
};
const r = { high: 50800, low: 49000, tr: 700, asOf: 0 };
const c = {
  ...validate(initial),
  balance: 10000,
  budget: 25.1,
  leverage: 10,
  custom: 50000,
};
function approx(v, w) {
  assert.ok(Math.abs(v - w) < 0.00001, v + " vs " + w);
}
test("Isolated BTCUSDT at 10x includes signed settlement, fees, maintenance and tick rounding", () => {
  const l = position("long", r, c, specs, 50000, 0.0001),
    s = position("short", r, { ...c, budget: 25.55 }, specs, 50000, 0.0001);
  // With an equal budget, the short does not pre-spend its projected 0.5 USDT receipt.
  assert.equal(position("short", r, c, specs, 50000, 0.0001).quantity, 0.098);
  assert.equal(l.quantity, 0.1);
  assert.equal(s.quantity, 0.1);
  approx(l.funding, 0.5);
  approx(s.funding, -0.5);
  approx(l.maintenance, 18.975);
  approx(s.maintenance, 19.525);
  approx(l.cost, 505.225);
  approx(s.cost, 505.775);
  approx(l.liquidation, 45148.99167);
  approx(s.liquidation, 54819.09698);
  assert.deepEqual(
    [l.profit, l.stop, s.profit, s.stop],
    [50560.4, 49809.9, 49450.3, 50199.8],
  );
  for (const v of [l, s]) {
    assert.ok(v.netProfit >= 10 && v.netLoss >= -5);
    assert.ok(-v.pnlDown <= c.budget && v.cost <= c.balance);
    const y = position(v.side, r, { ...c, events: 0 }, specs, 50000, -0.001);
    assert.equal(Math.abs(y.funding), 0);
    const reverse = position(v.side, r, c, specs, 50000, -0.0001);
    assert.ok(reverse.funding * v.funding < 0);
  }
});
test("Liquidation moves into another tier, with maintenance deduction and no extra margin", () => {
  approx(liquidationPrice(6, 50000, 10, -1, specs.tiers), 54810.94527);
  assert.equal(liquidationPrice(1, 50000, 1, 1, specs.tiers), null);
  assert.ok(Number.isNaN(liquidationPrice(50, 50000, 5, -1, specs.tiers)));
  const s = position(
    "short",
    r,
    { ...c, balance: 1e6, budget: 1900 },
    specs,
    50000,
    0,
  );
  assert.equal(s.tier.id, 2);
  approx(s.maintenance, s.quantity * 50000 * (0.005 + 1.1 * 0.00055) - 510);
  const x = position(
    "long",
    r,
    { ...c, leverage: 100, loss: 80 },
    specs,
    50000,
    0,
  );
  assert.equal(x.unprotected, true);
});
test("Quantity obeys the lot size and declines if available funds are insufficient", () => {
  assert.equal(typeof validate({ ...initial, budget: "1001" }), "string");
  assert.equal(typeof validate({ ...initial, events: "7" }), "string");
  assert.equal(
    typeof position("long", r, { ...c, balance: 1 }, specs, 50000, 0),
    "string",
  );
  assert.equal(typeof position("long", r, c, specs, 50000, 0.03), "string");
  for (const balance of [15, 280, 500, 8000]) {
    const v = position("short", r, { ...c, balance }, specs, 50000, -0.0001);
    assert.ok(v.cost + v.funding <= balance && v.pnlDown >= -c.budget);
    approx(Math.round(v.quantity * 1000), v.quantity * 1000);
  }
  approx(net(1, 50000, 50500, 0.00055, 5), 439.725);
});
test("Crossing alerts handle either direction and exact observed touches", () => {
  assert.equal(crossed(10, 11, 11), true);
  assert.equal(crossed(12, 10, 11), true);
  assert.equal(crossed(10, 10.1, 11), false);
});
const ascending = (d) =>
  Array.from({ length: 60 }, (_, i) => {
    const p = 50000 + i * d;
    return {
      time: i * 3600,
      open: p,
      high: p,
      low: p,
      close: p,
      volume: i === 59 ? 5 : 2,
    };
  });
test("Indicator alignment uses only consecutive complete candles and skips missing volumes", () => {
  const calc = (a) => indicators(a, 3600, 216000),
    u = ascending(1),
    x = calc(u);
  assert.deepEqual(
    [x.rsi, x.sma20, x.sma60, x.atrPct, x.macd, x.signal, x.rv],
    [100, 50049.5, 50029.5, 100 / 50059, 7, 7, 2.5],
  );
  assert.equal(calc(ascending(-1)).rsi, 0);
  assert.equal(calc(ascending(0)).rsi, 50);
  assert.equal(calc(u.map((b) => ({ ...b, volume: 0 }))).rv, null);
  assert.equal(calc(u.slice(1)), null);
  assert.deepEqual(calc([...u, { ...u[0], time: 216000, high: 1e7 }]), x);
});
test("Reject stale, invalid and gapped futures rows", () => {
  assert.throws(() =>
    unwrap(
      { retCode: 0, time: 1, result: { list: [{ symbol: "BTCUSDT" }] } },
      92000,
    ),
  );
  assert.throws(() =>
    unwrap(
      { retCode: 0, time: 100, result: { list: [{ symbol: "ETHUSDT" }] } },
      100,
    ),
  );
  assert.throws(() =>
    readBars(
      [
        [10800000, 10, 10, 10, 10, 1],
        [3600000, 10, 10, 10, 10, 1],
      ],
      3600,
    ),
  );
  assert.throws(() => readBars([[3600000, 10, 10, 11, 10, 1]], 3600));
});
test("Past funding affects net result only after entry; intrabar collisions prioritize liquidation and stop", () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({
    time: i * 3600,
    open: 50100,
    high: 50500,
    low: 50000,
    close: 50200,
    volume: 1,
  }));
  bars.push(
    {
      ...bars[0],
      time: 72000,
      high: 51000,
      low: 50000,
      open: 50200,
      close: 50250,
    },
    { ...bars[0], time: 75600, high: 52000, low: 49000 },
  );
  const h = {
    bars,
    marks: bars.map((b) => ({ ...b })),
    rates: new Map([
      [72000, 0.1],
      [75600, 0.0001],
    ]),
  };
  const run = () => backtest(h, c, specs, "long");
  const v = run();
  assert.equal(v.deals.length, 1);
  const d = v.deals[0];
  assert.equal(d.reason, "손절");
  assert.equal(d.start, 72000);
  assert.equal(d.end, 75600);
  approx(d.funding, d.qty * 0.0001 * 50100);
  assert.equal(v.maxStreak, 1);
  approx(v.returnPct, -v.mdd);
  h.rates.set(75600, -0.001);
  const w = run();
  assert.equal(w.deals[0].entry, d.entry);
  assert.ok(w.pnl > v.pnl);
  h.marks[21].low = 41000;
  assert.equal(run().deals[0].reason, "청산");
});

test("Journal includes all due historical settlements and rejects missing marks or rates", () => {
  const hour = 3600000;
  const marks = [
    { time: 8 * 3600, open: 50000 },
    { time: 16 * 3600, open: 51000 },
  ];
  const rows = [
    { time: 16 * hour, rate: -0.0001 },
    { time: 8 * hour, rate: 0.0002 },
    { time: 0, rate: 0.0003 },
  ];
  const v = accrued(marks, rows, 8 * hour, 8 * hour, 18 * hour);
  assert.equal(v.count, 2);
  approx(v.perBtc, 4.9);
  assert.throws(() =>
    accrued(marks.slice(1), rows, 8 * hour, 8 * hour, 18 * hour),
  );
  assert.throws(() =>
    accrued(marks, rows.slice(1), 8 * hour, 8 * hour, 18 * hour),
  );
});
