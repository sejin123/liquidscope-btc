import assert from "node:assert/strict";
import test from "node:test";
import { tradeFlags, tradePoints } from "../lib/tradeMarks.ts";

const h = 3600;
const base = Date.UTC(2026, 11, 15) / 1000;
const bars = (...times) => times.map((time) => ({ time }));
const closed = {
  start: base + 100.75,
  end: base + 2 * h,
  entry: 44400.1,
  exit: 43800,
  leverage: 2,
  side: "long",
  reason: "손절",
  pnl: -4.1,
};
const active = {
  start: closed.end,
  p: { side: "short", entry: 43800.2, leverage: 5 },
};
const book = { deals: [closed], active };
const partial = {
  at: base + h,
  price: 44700,
  qty: 0.003,
  pnl: 0.75,
  fees: 0.15,
  funding: 0,
};

test("Server entry timestamps keep fractions. Hourly exits precede same-instant entries", () => {
  const p = tradePoints(book, bars(base, base + h, base + 2 * h), h);
  assert.deepEqual(
    p.map((v) => [v.bar, v.at, v.kind, v.price, v.pnl, v.active]),
    [
      [base, closed.start, "entry", closed.entry, null, false],
      [base + h, closed.end, "exit", closed.exit, closed.pnl, false],
      [base + 2 * h, active.start, "entry", active.p.entry, null, true],
    ],
  );
  assert.equal(p[1].start, closed.start);
  assert.equal(p[1].reason, closed.reason);
  assert.equal(p[2].leverage, 5);
});

test("No inferred trades from absent data. Each visible endpoint stands on its own", () => {
  const last = closed.end - 60;
  assert.deepEqual(tradePoints(null, bars(base), h), []);
  assert.deepEqual(tradePoints(book, [], h), []);
  assert.deepEqual(tradePoints(book, bars(last - 60, last + 120), 60), []);
  const exit = tradePoints(book, bars(last), 60);
  assert.deepEqual(
    exit.map((v) => [v.bar, v.kind, v.at]),
    [[last, "exit", closed.end]],
  );
  const entry = tradePoints(book, bars(base, base + 60, closed.end), 60);
  assert.deepEqual(
    entry.map((v) => v.bar),
    [base + 60, closed.end],
  );
  assert.equal(
    entry.every((v) => v.kind === "entry"),
    true,
  );
  assert.equal(tradeFlags(exit, closed.start, 10)[0].position, "aboveBar");
  const bad = { ...closed, entry: null, exit: NaN };
  assert.deepEqual(tradePoints({ deals: [bad] }, bars(base, base + h), h), []);
});

test("Aggregation keeps one flag per kind, exact counts, selection before active then latest", () => {
  const short = {
    ...closed,
    start: base + 10,
    end: base + h,
    side: "short",
    reason: "익절",
    pnl: 8,
  };
  const long = { ...closed, start: base + h };
  const p = tradePoints({ deals: [long, short], active }, bars(base), 4 * h);
  const original = structuredClone(p);
  const f = tradeFlags(p, null, 8);
  assert.deepEqual(
    f.map((v) => [v.kind, v.label, v.count, v.position, v.start]),
    [
      ["exit", "2건", 2, "belowBar", long.start],
      ["entry", "숏 5×", 3, "aboveBar", active.start],
    ],
  );
  const selected = tradeFlags([...p].reverse(), short.start, 8, 4 * h);
  assert.deepEqual(
    selected.map((v) => [v.kind, v.label, v.count, v.highlight, v.position]),
    [
      ["entry", "숏 2×", 3, true, "aboveBar"],
      ["exit", "익절", 2, true, "belowBar"],
    ],
  );
  assert.deepEqual(p, original);
});

test("Same-side labels respect zoom, with selected exit ahead of active entry", () => {
  const p = tradePoints(book, bars(base, base + h, base + 2 * h), h);
  const tight = tradeFlags(p, closed.start, 8);
  assert.deepEqual(
    tight.map((v) => v.label),
    ["롱 2×", "손절", ""],
  );
  assert.equal(tight[2].highlight, true);
  const wide = tradeFlags(p, closed.start, 75, h);
  assert.deepEqual(
    wide.map((v) => v.label),
    ["롱 2×", "손절", "숏 5×"],
  );
  assert.deepEqual(
    tradeFlags(p, null, 10).map((v) => v.label),
    ["", "", "숏 5×"],
  );
});

test("A live reduction marks the opening candle, retains the position key and its own realized P&L", () => {
  const live = {
    deals: [],
    active: { start: closed.start, p: closed, partial },
  };
  const p = tradePoints(live, bars(partial.at - 60, partial.at), 60);
  assert.equal(p.length, 1);
  assert.deepEqual(p[0], {
    kind: "partial",
    side: "long",
    leverage: 2,
    active: true,
    reason: "부분 익절",
    at: partial.at,
    bar: partial.at,
    start: closed.start,
    price: partial.price,
    pnl: partial.pnl,
  });
  assert.equal(tradeFlags(p, null, 9)[0].label, "부분 익절");
  assert.deepEqual(tradePoints(live, bars(partial.at - 60), 60), []);
});

test("Closed reduction and final exit stay separate without double counting realized P&L", () => {
  const result = { deals: [{ ...closed, partial }] };
  const p = tradePoints(result, bars(base, base + h), h);
  assert.deepEqual(
    p.map((v) => [v.kind, v.bar, v.pnl, v.active]),
    [
      ["entry", base, null, false],
      ["partial", base + h, partial.pnl, false],
      ["exit", base + h, closed.pnl, false],
    ],
  );
  const f = tradeFlags(p, closed.start, 12, h);
  assert.notEqual(f[1].position, f[2].position);
  const wide = tradeFlags(
    tradePoints(result, bars(base), 4 * h),
    closed.start,
    12,
  );
  assert.deepEqual(
    wide.map((v) => v.label),
    ["롱 2×", "", "손절"],
  );
});

test("Open-time gaps, strategy and reversal exits use the new candle, while ordinary stops use the prior candle", () => {
  for (const change of [
    { reason: "전략 종료" },
    { reason: "반전 종료" },
    { reason: "손절", exitAtOpen: true },
  ]) {
    const p = tradePoints(
      { deals: [{ ...closed, ...change }], active },
      bars(closed.end - 60, closed.end),
      60,
    );
    assert.deepEqual(
      p.map((v) => [v.kind, v.bar, v.at]),
      [
        ["exit", closed.end, closed.end],
        ["entry", closed.end, closed.end],
      ],
    );
    const f = tradeFlags(p, closed.start, 8);
    assert.notEqual(f[0].position, f[1].position);
    assert.equal(f[0].label, change.reason);
  }
  const legacy = tradePoints(
    { deals: [{ ...closed, exitAtOpen: false }] },
    bars(closed.end - 60, closed.end),
    60,
  );
  assert.equal(legacy[0].bar, closed.end - 60);
});

test("Aggregated reductions prioritize one selected dot and skip malformed or post-exit slices", () => {
  const other = {
    ...closed,
    start: base + 2 * h,
    end: base + 4 * h,
    partial: { ...partial, at: base + 3 * h },
  };
  const p = tradePoints(
    { deals: [{ ...closed, partial }, other] },
    bars(base),
    4 * h,
  );
  const f = tradeFlags(p, closed.start, 12);
  assert.equal(f.length, 3);
  const dot = f.find((v) => v.kind === "partial");
  assert.equal(dot.count, 2);
  assert.equal(dot.start, closed.start);
  for (const bad of [
    { qty: 0 },
    { price: 0 },
    { at: closed.end + 1 },
    { pnl: null },
  ]) {
    const events = tradePoints(
      { deals: [{ ...closed, partial: { ...partial, ...bad } }] },
      bars(base),
      4 * h,
    );
    assert.equal(
      events.some((v) => v.kind === "partial"),
      false,
    );
  }
});
