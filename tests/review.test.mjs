import test from "node:test";
import assert from "node:assert/strict";
import { SOURCE } from "../lib/market.ts";
import { pairs, verifyPair } from "../lib/review.ts";

// Synthetic snapshots exercise the public schema. Never write these to storage.
function sample(day, bump = 0, length = 48) {
  const query = Date.parse(day + "T00:10:00+09:00");
  const iso = (ms) => new Date(ms).toISOString();
  const last = query - 600000;
  const data = Array.from({ length }, (_, i) => {
    const longUsd = i < length - 24 ? 900 : 1.1234 + bump;
    return {
      hour: iso(last - (length - 1 - i) * 3600000),
      symbol: "BTCUSDT",
      totalUsd: longUsd + 2,
      longUsd,
      shortUsd: 2,
      count: 3,
      maxSingleUsd: 2,
    };
  });
  const row = {
    day,
    queriedAt: iso(query),
    sourceAt: iso(last),
    sourceUrl: SOURCE,
    unit: "USD",
    total: 24 * (31234 + bump * 10000),
    long: 24 * (11234 + bump * 10000),
    short: 480000,
    count: 72,
  };
  return {
    row,
    snap: {
      ...row,
      evidence: { data, updatedAt: iso(last), source: "xoomar.com" },
    },
  };
}

const a = sample("2024-02-28"),
  b = sample("2024-02-29", 3, 24),
  c = sample("2024-03-01");
const rows = [a.row, b.row],
  snaps = [a.snap, b.snap];

test("Adjacent KST dates, newest pair first, without mutating input or bridging gaps", () => {
  const input = Object.freeze([b.row, sample("2024-03-03").row, a.row, c.row]);
  assert.deepEqual(pairs(input), [[b.row, c.row], rows]);
  assert.deepEqual(pairs([a.row, c.row]), []);
  assert.deepEqual(pairs([a.row, b.row, c.row, { ...b.row }]), []);
  assert.deepEqual(pairs([a.row, { ...b.row, device: true }]), []);
  assert.deepEqual(
    pairs([a.row, { ...b.row, sourceUrl: "synthetic://BTCUSDT" }]),
    [],
  );
  assert.deepEqual(pairs([...rows, { ...b.row, device: true }]), [rows]);
});

test("Sum the latest 24 only, in integer 0.0001 USD units, and preserve signed and zero day changes", () => {
  assert.deepEqual(verifyPair(rows, snaps), {
    ok: true,
    checks: [true, true],
    totals: [749616, 1469616],
    delta: 720000,
  });
  assert.equal(verifyPair([b.row, c.row], [b.snap, c.snap]).delta, -720000);
  const same = sample(b.row.day);
  assert.equal(verifyPair([a.row, same.row], [a.snap, same.snap]).delta, 0);
});

test("Fail closed for nonadjacent, swapped or repeated dates and snapshots", () => {
  for (const [pair, samples] of [
    [
      [a.row, c.row],
      [a.snap, c.snap],
    ],
    [
      [b.row, a.row],
      [b.snap, a.snap],
    ],
    [
      [a.row, a.row],
      [a.snap, a.snap],
    ],
    [rows, [b.snap, a.snap]],
    [rows, [a.snap, null]],
  ]) {
    const result = verifyPair(pair, samples);
    assert.equal(result.ok, false);
    assert.equal(result.delta, null);
  }
});

test("Reject mismatched metadata or normalized values even if ledger and snapshot were altered together", () => {
  for (const patch of [
    { unit: "KRW" },
    { sourceUrl: "synthetic://BTCUSDT" },
    { device: true },
    { day: "2024-02-28" },
    { queriedAt: "2024-02-29T00:10:00Z" },
    { queriedAt: "2024-02-28T15:10:00" },
    { sourceAt: "2024-02-28T14:00:00Z" },
    { total: b.row.total + 1 },
    { long: 1 },
    { short: 1 },
    { count: 1 },
  ]) {
    const result = verifyPair(
      [a.row, { ...b.row, ...patch }],
      [a.snap, { ...b.snap, ...patch }],
    );
    assert.deepEqual(result.checks, [true, false]);
    assert.equal(result.delta, null);
    assert.equal(result.totals[1], 1469616);
  }
  assert.equal(
    verifyPair(rows, [a.snap, { ...b.snap, queriedAt: "2024-02-28T15:11:00Z" }])
      .ok,
    false,
  );
  assert.equal(
    verifyPair([{ ...a.row, total: a.row.total + 1 }, b.row], snaps).ok,
    false,
  );
});

test("Reject malformed raw values, count errors, stale source, duplicates, gaps and mixed instruments", () => {
  for (const corrupt of [
    (e) => (e.source = "synthetic"),
    (e) => (e.updatedAt = "2024-02-28T13:00:00Z"),
    (e) => e.data.pop(),
    (e) => (e.data[1].hour = e.data[0].hour),
    (e) => (e.data[0].hour = "2024-02-27T10:00:00Z"),
    (e) => (e.data[0].symbol = "ETHUSDT"),
    (e) => (e.data[2].totalUsd = null),
    (e) => (e.data[2].longUsd = NaN),
    (e) => (e.data[2].shortUsd = "2"),
    (e) => (e.data[2].count = -1),
    (e) => (e.data[2].totalUsd += 1),
    (e) => (e.data[2].maxSingleUsd = Infinity),
  ]) {
    const bad = structuredClone(b.snap);
    corrupt(bad.evidence);
    const result = verifyPair(rows, [a.snap, bad]);
    assert.deepEqual(result.checks, [true, false]);
    assert.equal(result.delta, null);
  }
});

import { readFileSync } from "node:fs";
test("Archived public KST days keep matching hourly sums, timestamps and stored totals", () => {
  const { pair, snaps } = JSON.parse(
    readFileSync(
      new URL("../lib/review-evidence.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(pairs(pair), [pair]);
  const v = verifyPair(pair, snaps);
  assert.equal(v.ok, true);
  assert.deepEqual(
    v.totals,
    pair.map((row) => row.total),
  );
  assert.equal(v.delta, pair[1].total - pair[0].total);
});
