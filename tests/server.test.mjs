import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { account, archive, change, runClock } from "../lib/paperServer.ts";

class Statement {
  constructor(sql, params = []) {
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new Statement(this.sql, params);
  }
  async first(column) {
    const row = this.sql.get(...this.params);
    return column ? (row?.[column] ?? null) : (row ?? null);
  }
  execute() {
    if (this.sql.columns().length)
      return {
        success: true,
        meta: { changes: 0 },
        results: this.sql.all(...this.params),
      };
    const { changes } = this.sql.run(...this.params);
    return { success: true, meta: { changes }, results: [] };
  }
  async all() {
    return this.execute();
  }
  async run() {
    return this.execute();
  }
}

class MemoryD1 {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec(
      readFileSync(
        new URL("../drizzle/0003_chemical_sentry.sql", import.meta.url),
        "utf8",
      ),
    );
  }
  prepare(sql) {
    return new Statement(this.sqlite.prepare(sql));
  }
  async batch(statements) {
    this.sqlite.exec("BEGIN");
    try {
      const results = statements.map((s) => s.execute());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (e) {
      this.sqlite.exec("ROLLBACK");
      throw e;
    }
  }
}

const HOUR = 3600,
  base = Date.UTC(2026, 11, 15) / 1000;
const alice = "a".repeat(64),
  bob = "b".repeat(64);
const prefs = { seed: 2400.5, mode: "fixed", leverage: 7 };
const start = { action: "start", revision: null, prefs };

// Consecutive 1h candles with predictable upward momentum make gains, fees
// and carried positions deterministic without any exchange or network access.
function market() {
  const at = Date.now(),
    end = Math.floor(at / 1000 / HOUR) * HOUR;
  const count = 62 * 24 + 20;
  const price = (t) =>
    Math.round(600000 * Math.exp(((t - base) / HOUR) * 0.0015)) / 10;
  const bars = Array.from({ length: count }, (_, i) => {
    const time = end + (i - count) * HOUR,
      open = price(time),
      close = price(time + HOUR);
    return {
      time,
      open,
      close,
      high: close * 1.0008,
      low: open * 0.9992,
      volume: 40 + (i % 4),
    };
  });
  const marks = bars.map((b) => ({ ...b, volume: null }));
  const rates = new Map();
  for (let t = bars[0].time; t <= end; t += HOUR)
    if (t % (8 * HOUR) === 0) rates.set(t, 0.00012);
  const opening = { time: end, price: price(end), mark: price(end) };
  const tick = {
    at,
    price: price(end),
    mark: price(end),
    index: price(end),
    funding: 0.00012,
    next: (Math.floor(end / (8 * HOUR)) + 1) * 8 * HOUR * 1000,
    oi: 1,
    single: false,
    change: 0,
  };
  const rules = {
    tiers: [{ id: 1, cap: 1000000, mm: 0.0033, deduction: 0, max: 100 }],
    lot: 0.001,
    tick: 0.1,
    min: 0.001,
    minValue: 5,
    max: 1500,
    interval: 8 * HOUR * 1000,
    at,
  };
  return { h: { bars, marks, end, rates, opening }, tick, rules };
}

function setup(t) {
  const db = new MemoryD1();
  t.after(() => db.sqlite.close());
  let now,
    requests = 0;
  const move = (hours, minutes = 3) => {
    now = (base + hours * HOUR + minutes * 60) * 1000;
  };
  move(0);
  t.mock.method(Date, "now", () => now);
  return {
    db,
    move,
    load: async () => {
      requests++;
      return market();
    },
    requests: () => requests,
  };
}

test("Account state and archived trades are private to each owner after replacement", async (t) => {
  const { db, move, load } = setup(t);
  await change(db, alice, start, load);
  const empty = await account(db, bob);
  assert.equal(empty.book, null);
  assert.equal(empty.revision, null);
  await change(
    db,
    bob,
    { ...start, prefs: { seed: 500, mode: "auto", leverage: 2 } },
    load,
  );
  move(8);
  await runClock(db, load);
  const original = await account(db, alice),
    other = await account(db, bob);
  assert.ok(original.book.deals.length > 0);
  assert.deepEqual(original.book.prefs, prefs);
  assert.ok(other.book.deals.every((d) => d.leverage <= 2));
  const next = { seed: 10000, mode: "auto", leverage: 4 };
  await change(
    db,
    alice,
    { action: "replace", revision: original.revision, prefs: next },
    load,
  );
  const fresh = await account(db, alice);
  assert.deepEqual(fresh.book.prefs, next);
  assert.equal(fresh.book.balance, next.seed);
  assert.equal(fresh.book.deals.length, 0);
  assert.equal(fresh.archives.length, 1);
  const [{ account: id }] = fresh.archives;
  const saved = await archive(db, alice, id);
  assert.deepEqual(saved.deals, original.book.deals);
  assert.equal(saved.balance, original.book.balance);
  assert.equal(await archive(db, bob, id), null);
  const stillOther = await account(db, bob);
  assert.deepEqual(stillOther.book, other.book);
  assert.equal(stillOther.archives.length, 0);
});

test("Invalid preferences and stale tab revisions cannot overwrite a saved server account", async (t) => {
  const { db, load } = setup(t);
  for (const invalid of [
    { ...prefs, seed: 0 },
    { ...prefs, leverage: 21 },
    { ...prefs, mode: "other" },
  ]) {
    await assert.rejects(change(db, alice, { ...start, prefs: invalid }, load));
  }
  assert.equal((await account(db, alice)).book, null);
  await change(db, alice, start, load);
  const original = await account(db, alice);
  assert.equal(original.book.active.p.leverage, 7);
  const update = {
    action: "settings",
    revision: original.revision,
    prefs: { ...prefs, leverage: 3 },
  };
  await change(db, alice, update, load);
  const edited = await account(db, alice);
  assert.notEqual(edited.revision, original.revision);
  assert.equal(edited.book.prefs.leverage, 3);
  assert.equal(edited.book.active.p.leverage, 7);
  await assert.rejects(change(db, alice, start, load));
  await assert.rejects(
    change(db, alice, { ...update, prefs: { ...prefs, leverage: 11 } }, load),
  );
  await assert.rejects(
    change(
      db,
      alice,
      {
        ...update,
        revision: edited.revision,
        prefs: { ...prefs, leverage: 1.2 },
      },
      load,
    ),
  );
  const after = await account(db, alice);
  assert.equal(after.revision, edited.revision);
  assert.deepEqual(after.book, edited.book);
});

test("Invalid auto leverage floors and floors in fixed mode leave the account unchanged", async (t) => {
  const { db, load } = setup(t);
  const auto = { ...prefs, mode: "auto", leverage: 5 };
  const initial = await change(db, alice, { ...start, prefs: auto }, load);
  const command = { action: "settings", revision: initial.revision };
  for (const invalid of [
    ...[0, -1, 6, 2.5, "2", null, true].map((minLeverage) => ({
      ...auto,
      minLeverage,
    })),
    { ...prefs, minLeverage: 1 },
  ]) {
    await assert.rejects(
      change(db, alice, { ...command, prefs: invalid }, load),
      { status: 400 },
    );
  }
  const saved = await account(db, alice);
  assert.equal(saved.revision, initial.revision);
  assert.deepEqual(saved.book, initial.book);
});

test("A saved auto leverage floor applies to future server entries without resizing the open position", async (t) => {
  const { db, move } = setup(t);
  // Broad intrabar ranges give a 1x baseline under the legacy 5x cap.
  const volatile = async () => {
    const feed = market();
    for (const bars of [feed.h.bars, feed.h.marks]) {
      for (const b of bars) {
        b.high = b.close * 1.01;
        b.low = b.open * 0.99;
      }
    }
    return feed;
  };
  const auto = { ...prefs, mode: "auto", leverage: 5 };
  const initial = await change(db, alice, { ...start, prefs: auto }, volatile);
  assert.equal(initial.book.active.p.leverage, 1);
  const raised = { ...auto, minLeverage: 3 };
  await change(
    db,
    alice,
    { action: "settings", revision: initial.revision, prefs: raised },
    volatile,
  );
  const saved = await account(db, alice);
  assert.deepEqual(saved.book.prefs, raised);
  assert.equal(saved.book.running, true);
  assert.equal(saved.book.started, initial.book.started);
  assert.deepEqual(saved.book.active, initial.book.active);
  assert.deepEqual(saved.archives, []);
  // The second account starts with equal endpoints and shares the scheduled prediction.
  await change(
    db,
    bob,
    { ...start, prefs: { ...auto, minLeverage: 5 } },
    volatile,
  );
  move(8);
  assert.equal((await runClock(db, volatile)).status, "ok");
  const { book } = await account(db, alice);
  assert.deepEqual(book.prefs, raised);
  assert.equal(book.deals[0].leverage, 1);
  assert.ok(book.deals.length >= 2);
  for (const trade of [...book.deals.slice(1), book.active.p]) {
    assert.ok(
      trade.leverage >= raised.minLeverage && trade.leverage <= raised.leverage,
    );
  }
  const other = (await account(db, bob)).book;
  assert.equal(other.active.p.leverage, 5);
  assert.ok(other.deals.every((d) => d.leverage === 5));
});

test("The scheduled clock runs independently of visitors and never duplicates settlements or trades", async (t) => {
  const { db, move, load, requests } = setup(t);
  await runClock(db, load);
  assert.equal(requests(), 1);
  await runClock(db, load);
  assert.equal(requests(), 1);
  await change(db, alice, start, load);
  move(12);
  assert.equal((await runClock(db, load)).status, "ok");
  const reads = requests();
  const result = await account(db, alice);
  assert.equal(result.book.cursor, base + 12 * HOUR);
  assert.ok(result.book.deals.length >= 2);
  const count = () =>
    db.prepare("SELECT count(*) AS total FROM paper_trades").first("total");
  assert.equal(await count(), result.book.deals.length);
  assert.equal(
    new Set(result.book.deals.map((d) => d.start)).size,
    result.book.deals.length,
  );
  assert.equal(
    result.book.balance,
    result.book.deals.reduce((v, d) => v + d.pnl, prefs.seed),
  );
  // A duplicate within the same 15-minute slot must not fetch or write again.
  move(12, 12);
  await runClock(db, load);
  const repeated = await account(db, alice);
  assert.equal(requests(), reads);
  assert.equal(repeated.revision, result.revision);
  assert.deepEqual(repeated.book, result.book);
  assert.equal(await count(), result.book.deals.length);
});

test("A server review persists one partial fill and closes both legs in a single trade", async (t) => {
  const { db, move, load } = setup(t);
  move(7);
  const initial = await change(db, alice, start, load);
  const { entry, quantity, fee } = initial.book.active.p;
  const partialPrice = entry + 320,
    finalPrice = entry + 370;
  const fundingTime = base + 8 * HOUR;
  const count = () =>
    db.prepare("SELECT COUNT(*) AS n FROM paper_trades").first("n");
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " vs " + b);
  // Entry was mid-hour. The large earlier wick affects the model's ATR but
  // cannot fill the target. Two neutral reviews then reduce and close the long.
  const volatile = async () => {
    const feed = market();
    const { h, tick } = feed;
    for (const bars of [h.bars, h.marks]) {
      const first = bars.find((b) => b.time === fundingTime - HOUR);
      first.high = entry + 25000;
      first.close = partialPrice;
      if (h.end > fundingTime) {
        const next = bars.at(-1);
        next.open = next.low = partialPrice;
        next.close = next.high = finalPrice;
      }
    }
    h.opening.mark =
      h.opening.price =
      tick.mark =
      tick.price =
        h.end === fundingTime ? partialPrice : finalPrice;
    return feed;
  };
  move(8);
  assert.equal((await runClock(db, volatile)).status, "ok");
  const saved = await account(db, alice);
  const { active } = saved.book;
  const part = active.partial;
  assert.equal(part.at, fundingTime);
  assert.equal(part.price, partialPrice);
  assert.equal(active.reviews.length, 1);
  assert.equal(active.reviews[0].at, fundingTime);
  assert.equal(active.reviews[0].stop, active.p.stop);
  assert.ok(part.qty > 0 && active.p.quantity > 0);
  near(part.qty + active.p.quantity, quantity);
  const fundingPerBtc = partialPrice * 0.00012;
  near(part.funding, fundingPerBtc * part.qty);
  near(part.fees, (entry + partialPrice) * fee * part.qty);
  near(part.pnl, (partialPrice - entry) * part.qty - part.fees - part.funding);
  near(saved.book.balance, prefs.seed + part.pnl);
  assert.equal(await count(), 0);
  move(8, 30);
  await runClock(db, volatile);
  assert.deepEqual((await account(db, alice)).book, saved.book);

  move(9);
  assert.equal((await runClock(db, volatile)).status, "ok");
  const { book } = await account(db, alice);
  assert.equal(book.active, null);
  assert.equal(book.deals.length, 1);
  const [trade] = book.deals;
  assert.equal(trade.reason, "전략 종료");
  assert.equal(trade.qty, quantity);
  assert.equal(trade.exit, finalPrice);
  assert.deepEqual(trade.partial, part);
  assert.equal(trade.reviews.length, 2);
  assert.deepEqual(trade.reviews[0], active.reviews[0]);
  const gross =
    (partialPrice - entry) * part.qty +
    (finalPrice - entry) * active.p.quantity;
  near(trade.fees, part.fees + (entry + finalPrice) * fee * active.p.quantity);
  near(trade.funding, fundingPerBtc * quantity);
  near(trade.pnl, gross - trade.fees - trade.funding);
  near(book.balance, prefs.seed + trade.pnl);
  move(9, 30);
  await runClock(db, volatile);
  assert.equal(await count(), 1);
  assert.deepEqual((await account(db, alice)).book, book);
});

test("A failed hourly feed preserves the prior book and a later run catches up", async (t) => {
  const { db, move, load } = setup(t);
  await change(db, alice, start, load);
  move(4);
  await runClock(db, load);
  const before = await account(db, alice);
  assert.ok(before.book.deals.length > 0);
  move(5);
  const failed = await runClock(db, async () => {
    throw Error("mock feed unavailable");
  });
  assert.equal(failed.status, "retry");
  const after = await account(db, alice);
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.book, before.book);
  move(10);
  await runClock(db, load);
  const recovered = await account(db, alice);
  assert.equal(recovered.book.cursor, base + 10 * HOUR);
  assert.ok(recovered.book.deals.length > before.book.deals.length);
  assert.deepEqual(
    recovered.book.deals.slice(0, before.book.deals.length),
    before.book.deals,
  );
});

test("Pausing prevents new entries while protecting open positions and resuming keeps prior history", async (t) => {
  const { db, move, load } = setup(t);
  await change(db, alice, start, load);
  const before = await account(db, alice);
  await change(db, alice, { action: "pause", revision: before.revision }, load);
  move(8);
  await runClock(db, load);
  const stopped = await account(db, alice);
  assert.equal(stopped.book.running, false);
  assert.equal(stopped.book.active, null);
  assert.equal(stopped.book.deals.length, 1);
  await change(
    db,
    alice,
    { action: "resume", revision: stopped.revision },
    load,
  );
  const resumed = await account(db, alice);
  assert.equal(resumed.book.running, true);
  assert.equal(resumed.book.active.p.leverage, 7);
  assert.deepEqual(resumed.book.deals, stopped.book.deals);
});

test("Concurrent wake-ups share one lease, and competing replacements commit only one complete archive", async (t) => {
  const { db, move, load, requests } = setup(t);
  const original = await change(db, alice, start, load);
  move(4);
  const ready = Promise.withResolvers(),
    release = Promise.withResolvers();
  const first = runClock(db, async () => {
    ready.resolve();
    await release.promise;
    return load();
  });
  await ready.promise;
  const reads = requests();
  const duplicate = await runClock(db, load);
  release.resolve();
  assert.equal(duplicate.status, "busy");
  assert.equal((await first).status, "ok");
  assert.equal(requests(), reads + 1);
  const after = await account(db, alice);
  assert.notEqual(after.revision, original.revision);
  assert.equal(after.book.deals.length, 1);
  move(8);
  const replace = (seed) =>
    change(
      db,
      alice,
      {
        action: "replace",
        revision: after.revision,
        prefs: { ...prefs, seed },
      },
      load,
    );
  const outcomes = await Promise.allSettled([replace(1200), replace(1800)]);
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(
    outcomes.find((x) => x.status === "rejected").reason.status,
    409,
  );
  const fresh = await account(db, alice);
  assert.equal(fresh.archives.length, 1);
  assert.equal(fresh.book.deals.length, 0);
  assert.ok([1200, 1800].includes(fresh.book.balance));
  const saved = await archive(db, alice, fresh.archives[0].account);
  assert.equal(saved.deals.length, 2);
  assert.deepEqual(saved.deals[0], after.book.deals[0]);
  assert.equal(
    await db.prepare("SELECT COUNT(*) AS n FROM paper_trades").first("n"),
    2,
  );
});

test("A scheduler can drain the remaining accounts in the same hour without duplicating earlier batches", async (t) => {
  const { db, move, load } = setup(t);
  const owners = Array.from({ length: 41 }, (_, i) =>
    i.toString(16).padStart(64, "0"),
  );
  const opening = market();
  for (const owner of owners)
    await change(db, owner, start, async () => opening);
  move(4);
  assert.equal((await runClock(db, load)).status, "more");
  assert.equal((await runClock(db, load)).status, "ok");
  const states = await Promise.all(owners.map((owner) => account(db, owner)));
  assert.ok(
    states.every(
      (s) => s.book.cursor === base + 4 * HOUR && s.book.deals.length === 1,
    ),
  );
  const count = await db
    .prepare(
      "SELECT COUNT(DISTINCT account) AS accounts, COUNT(*) AS trades FROM paper_trades",
    )
    .first();
  assert.equal(count.accounts, owners.length);
  assert.equal(count.trades, owners.length);
});

const QUARTER = 900;

// Floors time independently of the hourly history. Each four completed
// quarters reproduce the corresponding hourly OHLC and total trading volume.
async function quarterMarket() {
  const feed = market();
  const { h, tick } = feed;
  const end = Math.floor(tick.at / 1000 / QUARTER) * QUARTER;
  const price = (t) =>
    Math.round(600000 * Math.exp(((t - base) / HOUR) * 0.0015)) / 10;
  const volume = (t) => 40 + (Math.floor(t / HOUR) % 4);
  for (const b of h.bars) b.volume = volume(b.time);
  const count = 1000;
  const bars = Array.from({ length: count }, (_, i) => {
    const time = end + (i - count) * QUARTER;
    const open = price(time),
      close = price(time + QUARTER);
    return {
      time,
      open,
      close,
      high: close * 1.0008,
      low: open * 0.9992,
      volume: volume(time) / 4,
    };
  });
  h.quarters = {
    bars,
    marks: bars.map((b) => ({ ...b, volume: null })),
    end,
    opening: { time: end, price: price(end), mark: price(end) },
  };
  tick.price = tick.index = tick.mark = price(end);
  return feed;
}

test("A mid-hour start reviews each new quarter once and applies funding only at settlement", async (t) => {
  const { db, move } = setup(t);
  move(7, 33);
  const { book } = await change(db, alice, start, quarterMarket);
  const first = base + 7 * HOUR + 2 * QUARTER;
  assert.equal(book.cursor, first);
  const held = book.active;
  const reviewed = [];
  let calls = 0;
  const load = async () => {
    calls++;
    return quarterMarket();
  };
  let due = 0;
  for (const [hours, minutes] of [
    [7, 48],
    [8, 3],
    [8, 18],
    [8, 33],
  ]) {
    move(hours, minutes);
    const boundary = first + (reviewed.length + 1) * QUARTER;
    reviewed.push(boundary);
    assert.equal((await runClock(db, load)).status, "ok");
    const saved = await account(db, alice);
    const { cursor, active } = saved.book;
    assert.equal(cursor, boundary);
    assert.equal(active.start, held.start);
    assert.deepEqual(
      active.reviews.map((r) => r.at),
      reviewed,
    );
    if (boundary === base + 8 * HOUR) {
      const { h } = await quarterMarket();
      due = h.quarters.opening.mark * held.p.quantity * h.rates.get(boundary);
      assert.ok(due > 0);
    }
    assert.ok(Math.abs(active.paid - due) < 1e-8);
    move(hours, minutes + 8);
    await runClock(db, load);
    const duplicate = await account(db, alice);
    assert.equal(calls, reviewed.length);
    assert.equal(duplicate.revision, saved.revision);
    assert.deepEqual(duplicate.book, saved.book);
  }
});

test("Retrying missed quarters yields the same trades, reviews and balance as sequential server runs", async (t) => {
  const { db, move } = setup(t);
  const delayed = new MemoryD1();
  t.after(() => delayed.sqlite.close());
  move(7, 18);
  const initial = await change(db, alice, start, quarterMarket);
  await change(delayed, alice, start, quarterMarket);
  move(7, 33);
  const failed = await runClock(delayed, async () => {
    throw Error("synthetic missing quarter feed");
  });
  assert.equal(failed.status, "retry");
  assert.deepEqual((await account(delayed, alice)).book, initial.book);
  for (let q = 1; q <= 20; q++) {
    move(7, 18 + 15 * q);
    assert.equal((await runClock(db, quarterMarket)).status, "ok");
  }
  assert.equal((await runClock(delayed, quarterMarket)).status, "ok");
  const expected = (await account(db, alice)).book;
  const caughtUp = (await account(delayed, alice)).book;
  assert.equal(expected.cursor, base + 12 * HOUR + QUARTER);
  assert.ok(expected.deals.length > 0);
  assert.ok(expected.deals[0].reviews.length >= 3);
  assert.ok(expected.deals[0].funding > 0);
  assert.equal(caughtUp.cursor, expected.cursor);
  assert.deepEqual(caughtUp.deals, expected.deals);
  assert.deepEqual(caughtUp.active, expected.active);
  assert.equal(caughtUp.balance, expected.balance);
  const rows = await delayed
    .prepare("SELECT count(*) AS n FROM paper_trades")
    .first("n");
  assert.equal(rows, expected.deals.length);
});

test("A quarter stop closes the position without making a fresh entry before the hourly boundary", async (t) => {
  const { db, move } = setup(t);
  move(6, 3);
  const { book } = await change(db, alice, start, quarterMarket);
  const at = base + 6 * HOUR;
  const load = async () => {
    const feed = await quarterMarket();
    const { h } = feed;
    for (const series of [h, h.quarters]) {
      const time = series === h ? at : at + QUARTER;
      for (const bars of [series.bars, series.marks]) {
        const wick = bars.find((b) => b.time === time);
        if (wick) wick.low = book.active.p.stop - 5;
      }
    }
    return feed;
  };
  move(6, 33);
  await runClock(db, load);
  const stopped = (await account(db, alice)).book;
  assert.equal(stopped.deals.length, 1);
  assert.equal(stopped.deals[0].end, at + 2 * QUARTER);
  assert.equal(stopped.deals[0].reason, "손절");
  assert.equal(stopped.active, null);
  assert.equal(stopped.running, true);
  move(6, 48);
  await runClock(db, load);
  const waiting = (await account(db, alice)).book;
  assert.equal(waiting.cursor, at + 3 * QUARTER);
  assert.equal(waiting.active, null);
  assert.deepEqual(waiting.deals, stopped.deals);
  move(7, 3);
  await runClock(db, load);
  const next = (await account(db, alice)).book;
  assert.equal(next.active.start, at + HOUR);
  assert.deepEqual(next.deals, stopped.deals);
});
