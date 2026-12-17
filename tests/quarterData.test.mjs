import test from "node:test";
import assert from "node:assert/strict";
import { quarters, refreshQuarters } from "../lib/derivatives.ts";

const step = 900;
const latest = Date.UTC(2026, 10, 16, 2, 45) / 1000;
const signal = new AbortController().signal;

function market(t, edit = () => {}) {
  let now = (latest + 45) * 1000;
  const calls = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { pathname, searchParams: params } = new URL(url);
    const mark = pathname === "/v5/market/mark-price-kline";
    assert.ok(mark || pathname === "/v5/market/kline");
    assert.equal(params.get("category"), "linear");
    assert.equal(params.get("symbol"), "BTCUSDT");
    assert.equal(params.get("interval"), "15");
    assert.equal(options.credentials, "omit");
    const size = Number(params.get("limit"));
    const end = Number(params.get("end"));
    assert.ok(size > 0 && size <= 1000 && end <= now);
    const newest = Math.floor(end / 900000) * step;
    calls.push({ mark, size, newest });
    const list = Array.from({ length: size }, (_, i) => {
      const time = newest - i * step;
      const row = [time * 1000, mark ? 50020 : 50000, 50100, 49900, 50040];
      if (!mark) row.push(125);
      return row.map(String);
    });
    const body = { retCode: 0, result: { list }, time: now };
    edit({
      list,
      body,
      mark,
      newest,
      rollover: () => {
        now = (latest + step) * 1000;
        body.time = now;
      },
    });
    return Response.json(body);
  });
  return calls;
}

test("Quarter refresh reuses settled bars and replaces the overlap without mutating the chart", async (t) => {
  const calls = market(t);
  const initial = await quarters(signal, 1000, latest - step);
  const before = structuredClone(initial);
  calls.length = 0;
  const next = await refreshQuarters(signal, 1000, initial);
  assert.deepEqual(
    calls.map((x) => x.size),
    [6, 6],
  );
  assert.equal(next.bars[0], initial.bars[1]);
  assert.deepEqual(initial, before);
  assert.equal(await refreshQuarters(signal, 1000, next), next);
  assert.equal(calls.length, 2);
  assert.deepEqual(next, await quarters(signal, 1000));
});
test("Interrupted mark refresh retains both previous series, then catches up in order", async (t) => {
  let fail = false;
  market(t, ({ mark, list }) => {
    if (mark && fail) list.pop();
  });
  const old = await quarters(signal, 1000, latest - 5 * step);
  const before = structuredClone(old);
  fail = true;
  await assert.rejects(refreshQuarters(signal, 1000, old));
  assert.deepEqual(old, before);
  fail = false;
  assert.deepEqual(
    await refreshQuarters(signal, 1000, old),
    await quarters(signal, 1000),
  );
});

test("31 days of Bybit 15m trade and mark candles are contiguous, with only two prices from the new opening", async (t) => {
  const calls = market(t, ({ list, newest }) => {
    if (newest === latest) list[0].splice(2, 3, "80000", "10000", "65000");
  });
  const n = 31 * 96;
  const q = await quarters(signal, n);
  for (const mark of [false, true]) {
    assert.deepEqual(
      calls.filter((x) => x.mark === mark).map((x) => x.size),
      [1000, 1000, 977],
    );
    const series = mark ? q.marks : q.bars;
    assert.equal(series.length, n);
    assert.ok(
      series.every(
        (b, i) =>
          b.time === latest - (n - i) * step &&
          b.high === 50100 &&
          b.low === 49900 &&
          b.close === 50040 &&
          b.volume === (mark ? null : 125),
      ),
    );
  }
  assert.equal(q.end, latest);
  assert.deepEqual(q.opening, { time: latest, price: 50000, mark: 50020 });
});

test("Explicit historical end excludes all later data, including its own closing move", async (t) => {
  const until = latest - 12 * step;
  const calls = market(t, ({ list, newest }) => {
    if (newest === until) list[0].splice(2, 3, "90000", "1000", "80000");
  });
  const q = await quarters(signal, 999, until);
  assert.equal(calls.length, 2);
  assert.equal(q.end, until);
  assert.deepEqual(q.opening, { time: until, price: 50000, mark: 50020 });
  assert.equal(q.bars.at(-1).time, until - step);
  assert.equal(q.marks.at(-1).time, until - step);
  assert.equal(q.bars.at(-1).close, 50040);
});

test("Invalid counts, unaligned end, milliseconds or a future boundary cannot request data", async (t) => {
  const calls = market(t);
  for (const count of [0, -2, 1.5, Infinity, NaN])
    await assert.rejects(quarters(signal, count));
  for (const end of [0, null, latest - 1, latest + step, latest * 1000])
    await assert.rejects(quarters(signal, 1, end));
  assert.equal(calls.length, 0);
});

test("Reject a duplicate page boundary even if each individual page is contiguous", async (t) => {
  market(t, ({ mark, list, newest }) => {
    if (mark && newest < latest)
      for (const row of list) row[0] = String(Number(row[0]) + 900000);
  });
  await assert.rejects(quarters(signal, 1002));
});

test("Missing or malformed candles and stale data never generate a substitute candle", async (t) => {
  let corrupt;
  market(t, (ctx) => {
    if (ctx.mark) corrupt(ctx);
  });
  for (const fault of [
    ({ list }) => list.pop(),
    ({ list }) => {
      list[1][0] = list[2][0];
    },
    ({ list }) => {
      list[1][2] = "30";
    },
    ({ body }) => {
      body.time -= 180000;
    },
    ({ body }) => {
      body.time = latest * 1000 - 1;
    },
  ]) {
    corrupt = fault;
    await assert.rejects(quarters(signal, 4));
  }
});

test("Live loading rejects a changed quarter boundary during the request", async (t) => {
  market(t, ({ rollover }) => rollover());
  await assert.rejects(quarters(signal, 1));
});
