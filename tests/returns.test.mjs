import { test } from "node:test";
import assert from "node:assert/strict";
import { returnLabel, marginReturn } from "../lib/returns.ts";
test("Account uses the configured opening balance, including credited partial fills once", () => {
  const seed = 2400,
    closed = 35,
    partial = 25;
  const balance = seed + closed + partial;
  assert.equal(returnLabel(balance - seed, seed), "+2.50%");
  assert.equal(returnLabel(closed, seed), "+1.46%");
  assert.equal(returnLabel(-60, seed), "−2.50%");
  assert.equal(returnLabel(-0, seed), "0.00%");
});
test("Deal and partial returns use their own entry quantities and leverage", () => {
  const deal = { entry: 60000, leverage: 10, qty: 0.02, pnl: -3 };
  const partial = { qty: 0.005, pnl: 1.5 };
  assert.equal(marginReturn(deal, deal), "−2.50%");
  assert.equal(marginReturn(deal, partial), "+5.00%");
  assert.equal(marginReturn({ ...deal, leverage: 5 }, partial), "+2.50%");
  assert.equal(marginReturn(deal, { qty: 0.02, pnl: -120 }), "−100.00%");
});
test("Invalid bases never display a misleading percentage, tiny returns retain their sign", () => {
  for (const invalid of [0, -1, Infinity, NaN])
    assert.equal(returnLabel(1, invalid), "—");
  assert.equal(returnLabel(NaN, 100), "—");
  assert.equal(
    marginReturn({ entry: 10, leverage: 0 }, { qty: 1, pnl: 1 }),
    "—",
  );
  assert.equal(
    marginReturn({ entry: 10, leverage: 2 }, { qty: 0, pnl: 1 }),
    "—",
  );
  assert.equal(returnLabel(0.02, 1000), "+0.002%");
  assert.equal(returnLabel(-0.02, 100000), "−0.00002%");
});
