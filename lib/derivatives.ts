import type { Bar, Interval } from "./candles";

const base = "https://api.bybit.com/v5/market/";
export const marketUrl = (route: string, params = "") =>
  base + route + "?category=linear&symbol=BTCUSDT" + params;
export type Tier = {
  id: number;
  cap: number;
  mm: number;
  deduction: number;
  max: number;
};
export type Rules = {
  tiers: Tier[];
  tick: number;
  lot: number;
  min: number;
  max: number;
  minValue: number;
  interval: number;
  at: number;
};
export type Tick = {
  at: number;
  price: number;
  mark: number;
  index: number;
  funding: number;
  next: number;
  oi: number;
  change: number;
  single: boolean;
};
export type QuarterData = {
  bars: Bar[];
  marks: Bar[];
  end: number;
  opening: { time: number; price: number; mark: number };
};
export type HistoryData = {
  bars: Bar[];
  marks: Bar[];
  rates: Map<number, number>;
  end: number;
  opening?: { time: number; price: number; mark: number };
  quarters?: QuarterData;
};
function requireData(condition: unknown): asserts condition {
  if (!condition)
    throw Error("Bybit 응답 형식이나 조회 시각을 확인할 수 없습니다.");
}
function numeric(n: unknown, pos = true) {
  requireData(
    ((typeof n === "string" && n.trim() !== "") || typeof n === "number") &&
      Number.isFinite(Number(n)) &&
      (!pos || Number(n) > 0),
  );
  return Number(n);
}
export function unwrap(data: any, now: number) {
  requireData(
    data?.retCode === 0 &&
      Array.isArray(data.result?.list) &&
      data.result.list.length &&
      (!data.result.symbol || data.result.symbol === "BTCUSDT") &&
      (!data.result.category || data.result.category === "linear"),
  );
  const at = numeric(data.time);
  requireData(Math.abs(at - now) < 90000);
  const list: any[] = data.result.list;
  requireData(list.every((x) => Array.isArray(x) || x?.symbol === "BTCUSDT"));
  return { list, at };
}
async function get(path: string, signal: AbortSignal, qs = "") {
  const r = await fetch(marketUrl(path, qs), {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(11000)]),
  });
  if (!r.ok) throw Error("Bybit 연결 실패 (HTTP " + r.status + ")");
  return unwrap(await r.json(), Date.now());
}
export async function ticker(signal: AbortSignal): Promise<Tick> {
  const {
    list: [a],
    at,
  } = await get("tickers", signal);
  const next = numeric(a.nextFundingTime),
    funding = numeric(a.fundingRate, false);
  requireData(
    next > at &&
      next - at <= 86400000 &&
      Math.abs(funding) < 1 &&
      Date.now() - at < 25000,
  );
  return {
    at,
    price: numeric(a.lastPrice),
    mark: numeric(a.markPrice),
    index: numeric(a.indexPrice),
    funding,
    next,
    oi: numeric(a.singleOpenInterest || a.openInterest),
    single: !!a.singleOpenInterest,
    change: 100 * numeric(a.price24hPcnt, false),
  };
}
export async function ratio(signal: AbortSignal) {
  const {
    list: [a],
    at,
  } = await get("account-ratio", signal, "&period=1h&limit=1");
  const long = numeric(a.buyRatio, false),
    short = numeric(a.sellRatio, false),
    time = numeric(a.timestamp);
  requireData(
    Math.abs(long + short - 1) < 0.001 &&
      long >= 0 &&
      short >= 0 &&
      at >= time &&
      at - time < 7300000,
  );
  return { long, short, time };
}
export type Payment = { time: number; rate: number };
async function payments(signal: AbortSignal, size: number): Promise<Payment[]> {
  const { list, at } = await get("funding/history", signal, "&limit=" + size);
  const result = list.map((x) => ({
    time: numeric(x.fundingRateTimestamp),
    rate: numeric(x.fundingRate, false),
  }));
  requireData(
    result.every(
      (p, i) =>
        p.time <= at &&
        p.time % 3600000 === 0 &&
        Math.abs(p.rate) < 1 &&
        (!i || p.time < result[i - 1].time),
    ),
  );
  return result;
}
export const previousRate = async (signal: AbortSignal) =>
  (await payments(signal, 1))[0];
// Always ask for a fixed public window. User quantities, times and P&L stay on the device.
export function accrued(
  marks: Bar[],
  events: Payment[],
  next: number,
  interval: number,
  now: number,
) {
  const due = events.filter((v) => v.time >= next && v.time <= now);
  const prices = new Map(marks.map((b) => [b.time * 1000, b.open]));
  requireData(
    due.length > 0 &&
      due.at(-1)!.time === next &&
      now - due[0].time < interval &&
      due.every(
        (v, i) =>
          prices.has(v.time) && (!i || due[i - 1].time - v.time <= interval),
      ),
  );
  return {
    count: due.length,
    perBtc: due.reduce((sum, v) => sum + prices.get(v.time)! * v.rate, 0),
  };
}
export async function journalFunding(
  signal: AbortSignal,
  next: number,
  interval: number,
) {
  const [events, batch] = await Promise.all([
    payments(signal, 200),
    get("mark-price-kline", signal, "&interval=60&limit=1000"),
  ]);
  return accrued(
    readBars(batch.list, 3600, true),
    events,
    next,
    interval,
    Date.now(),
  );
}
export async function rules(signal: AbortSignal): Promise<Rules> {
  const [
    { list, at },
    {
      list: [p],
    },
  ] = await Promise.all([
    get("risk-limit", signal),
    get("instruments-info", signal),
  ]);
  const tiers = list
    .map((t) => ({
      id: numeric(t.id),
      cap: numeric(t.riskLimitValue),
      mm: numeric(t.maintenanceMargin),
      max: numeric(t.maxLeverage),
      deduction:
        t.mmDeduction === "" && t.isLowestRisk === 1
          ? 0
          : numeric(t.mmDeduction, false),
    }))
    .sort((a, b) => a.cap - b.cap);
  requireData(
    tiers[0].deduction === 0 &&
      tiers.every(
        (t, i) =>
          t.mm < 1 &&
          t.deduction >= 0 &&
          (!i || (t.cap > tiers[i - 1].cap && t.mm >= tiers[i - 1].mm)),
      ),
  );
  requireData(
    p.contractType === "LinearPerpetual" &&
      p.status === "Trading" &&
      p.settleCoin === "USDT",
  );
  const f = p.lotSizeFilter;
  return {
    at,
    tiers,
    tick: numeric(p.priceFilter.tickSize),
    lot: numeric(f.qtyStep),
    min: numeric(f.minOrderQty),
    max: numeric(f.maxOrderQty),
    minValue: numeric(f.minNotionalValue),
    interval: numeric(p.fundingInterval) * 60000,
  };
}
export function readBars(list: any[], step: Interval, mark = false): Bar[] {
  const bars = list
    .map((b) => {
      requireData(Array.isArray(b));
      const [time, open, high, low, close] = b
        .slice(0, 5)
        .map((n) => numeric(n));
      const volume = mark ? null : numeric(b[5], false);
      requireData(
        time % (1000 * step) === 0 &&
          low <= Math.min(open, close) &&
          high >= Math.max(open, close) &&
          (volume === null || volume >= 0),
      );
      return { time: time / 1000, open, high, low, close, volume };
    })
    .reverse();
  requireData(bars.every((v, i) => !i || v.time === bars[i - 1].time + step));
  return bars;
}
export async function klines(signal: AbortSignal, step: Interval) {
  const start = Math.floor(Date.now() / (1000 * step)) * step;
  const { list, at } = await get(
    "kline",
    signal,
    "&interval=" + (step === 86400 ? "D" : step / 60) + "&limit=300",
  );
  const bars = readBars(list, step);
  requireData(
    bars.length >= 61 &&
      bars.at(-1)!.time >= start - step &&
      bars.at(-1)!.time <= start + step,
  );
  return { bars, at, start, step };
}
// The requested end is the UTC-second start of the opening bar. Only its two
// open prices are exposed, including when replaying a past quarter.
export async function quarters(
  signal: AbortSignal,
  count: number,
  end?: number,
): Promise<QuarterData> {
  const step = 900;
  const floor = (ms: number) => Math.floor(ms / (step * 1000)) * step;
  const now = Date.now(),
    latest = floor(now),
    until = end === undefined ? latest : end;
  requireData(
    Number.isSafeInteger(count) &&
      count > 0 &&
      Number.isSafeInteger(until) &&
      until % step === 0 &&
      until <= latest &&
      until - count * step > 0,
  );
  async function pages(mark: boolean) {
    const all: Bar[] = [];
    let cursor = until + step;
    while (all.length < count + 1) {
      const size = Math.min(1000, count + 1 - all.length);
      const { list, at } = await get(
        mark ? "mark-price-kline" : "kline",
        signal,
        "&interval=15&limit=" +
          size +
          "&end=" +
          Math.min(now, cursor * 1000 - 1),
      );
      const page = readBars(list, step, mark);
      requireData(
        at >= until * 1000 &&
          page.length === size &&
          page.at(-1)?.time === cursor - step,
      );
      all.unshift(...page);
      cursor = page[0].time;
    }
    return all;
  }
  const [bars, marks] = await Promise.all([pages(false), pages(true)]);
  const price = bars.pop()!.open,
    mark = marks.pop()!.open;
  requireData(end !== undefined || floor(Date.now()) === latest);
  return { bars, marks, end: until, opening: { time: until, price, mark } };
}

// Refresh just the missing confirmed candles. Fetch a small overlap for
// exchange revisions and keep the previous snapshot intact until both sides agree.
export async function refreshQuarters(
  signal: AbortSignal,
  count: number,
  prev?: QuarterData,
): Promise<QuarterData> {
  const end = Math.floor(Date.now() / 900000) * 900;
  const gap = prev ? (end - prev.end) / 900 : count;
  if (
    !prev ||
    prev.bars.length !== count ||
    prev.marks.length !== count ||
    !Number.isInteger(gap) ||
    gap < 0 ||
    gap + 4 >= count
  )
    return quarters(signal, count);
  if (gap === 0) return prev;
  const tail = await quarters(signal, gap + 4);
  const join = (rows: Bar[], updates: Bar[]) => {
    const keep = rows.slice(gap, -4);
    requireData(keep.at(-1)!.time + 900 === updates[0].time);
    return keep.concat(updates);
  };
  return {
    ...tail,
    bars: join(prev.bars, tail.bars),
    marks: join(prev.marks, tail.marks),
  };
}
export async function history(
  signal: AbortSignal,
  days: number,
  interval: number,
  withOpen = false,
): Promise<HistoryData> {
  const now = Date.now();
  const end = Math.floor(now / 3600000) * 3600;
  const start = end - (24 * days + 20) * 3600;
  async function pages(mark: boolean) {
    const all: Bar[] = [];
    let cursor = withOpen ? end + 3600 : end;
    while (cursor > start) {
      const size = Math.min(1000, (cursor - start) / 3600);
      const { list } = await get(
        mark ? "mark-price-kline" : "kline",
        signal,
        "&interval=60&limit=" +
          size +
          "&end=" +
          Math.min(now, cursor * 1000 - 1),
      );
      const bars = readBars(list, 3600, mark);
      requireData(bars.length === size && bars.at(-1)?.time === cursor - 3600);
      all.unshift(...bars);
      cursor = bars[0].time;
    }
    return all;
  }
  async function funding() {
    const rates = new Map<number, number>();
    let cursor = withOpen ? end + 1 : end;
    while (cursor > start) {
      const { list } = await get(
        "funding/history",
        signal,
        "&limit=200&endTime=" + Math.min(now, cursor * 1000 - 1),
      );
      for (const row of list) {
        const time = numeric(row.fundingRateTimestamp) / 1000;
        const rate = numeric(row.fundingRate, false);
        requireData(time % 3600 === 0 && time < cursor && Math.abs(rate) < 1);
        if (time >= start) rates.set(time, rate);
        cursor = time;
      }
    }
    const times = [...rates.keys()];
    requireData(
      times.length > 0 &&
        (end - times[0] + (withOpen ? 1 : 0)) * 1000 <= interval &&
        (times.at(-1)! - start) * 1000 < interval &&
        times.every((t, i) => !i || (times[i - 1] - t) * 1000 <= interval),
    );
    return rates;
  }
  const [bars, marks, rates] = await Promise.all([
    pages(false),
    pages(true),
    funding(),
  ]);
  if (!withOpen) return { bars, marks, rates, end };
  // Keep the unfinished candle out of training and all high/low checks.
  const current = bars.pop()!,
    currentMark = marks.pop()!;
  requireData(
    current.time === end &&
      currentMark.time === end &&
      Math.floor(Date.now() / 3600000) * 3600 === end,
  );
  return {
    bars,
    marks,
    rates,
    end,
    opening: { time: end, price: current.open, mark: currentMark.open },
  };
}

export function indicators(bars: Bar[], step: Interval, asOf: number) {
  const a = bars.filter((b) => b.time < asOf).slice(-250);
  if (
    a.length < 60 ||
    a.some((v, i) => v.time !== asOf - (a.length - i) * step)
  )
    return null;
  const c = a.map((b) => b.close);
  const last = (xs: number[]) => xs.at(-1)!;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  function smooth(xs: number[], n: number, alpha = 2 / (n + 1)) {
    let y = mean(xs.slice(0, n));
    const out = [y];
    for (const x of xs.slice(n)) out.push((y += alpha * (x - y)));
    return out;
  }
  const wilder = (xs: number[]) => last(smooth(xs, 14, 1 / 14));
  const changes = c.slice(1).map((v, i) => v - c[i]);
  const gain = wilder(changes.map((d) => Math.max(d, 0)));
  const loss = wilder(changes.map((d) => Math.max(-d, 0)));
  const atr = wilder(
    a.slice(1).map((b, i) => Math.max(b.high, c[i]) - Math.min(b.low, c[i])),
  );
  const fast = smooth(c, 12).slice(14);
  const m = smooth(c, 26).map((v, i) => fast[i] - v);
  const vol = a.slice(-21).map((b) => b.volume ?? NaN);
  const base = mean(vol.slice(0, -1));
  return {
    close: last(c),
    rsi: gain + loss > 0 ? (100 * gain) / (gain + loss) : 50,
    macd: last(m),
    signal: last(smooth(m, 9)),
    sma20: mean(c.slice(-20)),
    sma60: mean(c.slice(-60)),
    rv:
      base > 0 && vol.every((v) => Number.isFinite(v) && v >= 0)
        ? last(vol) / base
        : null,
    atrPct: (100 * atr) / last(c),
  };
}
