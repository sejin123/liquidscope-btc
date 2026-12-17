export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};
export type TradeTick = {
  price: number;
  at: number;
  range?: { first: number; open: number; high: number; low: number };
};
export type Quote = TradeTick & {
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
};
export const intervals = [
  [60, "1분"],
  [300, "5분"],
  [900, "15분"],
  [3600, "1시간"],
  [14400, "4시간"],
  [86400, "1일"],
] as const;
export type Interval = (typeof intervals)[number][0];
export const product = "https://api.exchange.coinbase.com/products/BTC-USD";
export const bucket = (seconds: number, interval: number) =>
  Math.floor(seconds / interval) * interval;
export const sourceStep = (interval: Interval) =>
  interval === 14400 ? 3600 : interval;
export function candleUrl(interval: Interval, before?: number) {
  const step = sourceStep(interval);
  const url = new URL(product + "/candles");
  url.searchParams.set("granularity", String(step));
  // Include trades up to the request, not just the start of the current minute.
  const end =
    before !== undefined ? before - step : Math.floor(Date.now() / 1000);
  const start = bucket(end, step) - 275 * step;
  url.searchParams.set("start", new Date(start * 1000).toISOString());
  url.searchParams.set("end", new Date(end * 1000).toISOString());
  return url.toString();
}
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
export function parseBars(raw: unknown, interval: Interval, now: number) {
  const step = sourceStep(interval);
  if (!Array.isArray(raw)) throw Error("format");
  const unique = new Map<number, Bar>();
  for (const row of raw) {
    if (!Array.isArray(row)) throw Error("format");
    const [time, low, high, open, close, volume] = row;
    if (
      !positive(time) ||
      time % step !== 0 ||
      time * 1000 > now + 5000 ||
      ![low, high, open, close].every(positive) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      !Number.isFinite(volume) ||
      volume < 0
    )
      throw Error("format");
    unique.set(time, { time, open, high, low, close, volume });
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}
export function mergeBars(older: Bar[], newer: Bar[]) {
  const unique = new Map<number, Bar>();
  for (const r of [...older, ...newer]) unique.set(r.time, r);
  return [...unique.values()].sort((a, b) => a.time - b.time);
}
export function aggregateBars(input: Bar[], interval: Interval, now: number) {
  if (interval !== 14400) return input;
  const groups = new Map<number, Bar[]>();
  for (const r of input) {
    const start = bucket(r.time, interval);
    if (!groups.has(start)) groups.set(start, []);
    groups.get(start)!.push(r);
  }
  const output: Bar[] = [];
  for (const [time, group] of groups) {
    const expected = Math.min(4, 1 + Math.floor((now / 1000 - time) / 3600));
    if (
      group.length !== expected ||
      group.some((v, i) => v.time !== time + i * 3600)
    )
      continue;
    output.push({
      time,
      open: group[0].open,
      close: group.at(-1)!.close,
      high: Math.max(...group.map((t) => t.high)),
      low: Math.min(...group.map((t) => t.low)),
      volume: group.some((v) => v.volume === null)
        ? null
        : group.reduce((s, v) => s + v.volume!, 0),
    });
  }
  return output;
}
export function parseQuote(data: unknown, now: number, stats?: unknown): Quote {
  const item = data as Record<string, unknown>,
    extra = stats as Record<string, unknown> | undefined;
  const price = Number(item?.price),
    at = Date.parse(String(item?.time));
  if (
    !positive(price) ||
    !positive(at) ||
    at > now + 10000 ||
    now - at > 120000 ||
    (item?.product_id !== undefined && item.product_id !== "BTC-USD")
  )
    throw Error("ticker");
  const number = (v: unknown) => (positive(Number(v)) ? Number(v) : null);
  const high = number(item.high_24h ?? extra?.high),
    low = number(item.low_24h ?? extra?.low);
  return {
    price,
    at,
    open: number(item.open_24h ?? extra?.open),
    high: high ? Math.max(high, price) : null,
    low: low ? Math.min(low, price) : null,
    volume: number(item.volume_24h ?? extra?.volume),
  };
}
// Preserve trades between UI paints, without carrying 24h stats into a wick.
export function collectTrade(prev: Quote | null, q: Quote): Quote {
  if (prev && prev.at > q.at) return prev;
  const prior =
    prev && bucket(prev.at, 60000) === bucket(q.at, 60000) ? prev.range : null;
  return {
    ...q,
    range: {
      first: prior?.first ?? q.at,
      open: prior?.open ?? q.price,
      high: Math.max(q.price, prior?.high ?? q.price),
      low: Math.min(q.price, prior?.low ?? q.price),
    },
  };
}
// Keep the exchange volume unchanged. A ticker update is not a volume sample.
export function applyQuote(bars: Bar[], quote: TradeTick, step: number) {
  const last = bars.at(-1);
  if (!last) return bars;
  const time = bucket(quote.at / 1000, step),
    p = quote.price;
  if (time < last.time || !positive(p) || !positive(quote.at)) return bars;
  const range = quote.range;
  const high = range?.high ?? p,
    low = range?.low ?? p;
  if (time === last.time)
    return [
      ...bars.slice(0, -1),
      {
        ...last,
        close: p,
        high: Math.max(high, last.high),
        low: Math.min(low, last.low),
      },
    ];
  // Start the next live candle only when we actually observed its opening seconds.
  if (
    time !== last.time + step ||
    (range?.first ?? quote.at) / 1000 - time > 10
  )
    return bars;
  return [
    ...bars,
    { time, open: range?.open ?? p, high, low, close: p, volume: null },
  ];
}

export type LiveBars = { step: number; at: number; bars: Bar[] };
// A display-only overlay. Analytics and trading keep their original snapshots.
export function mergeLiveBars(
  rows: Bar[],
  step: number,
  snapshotAt: number,
  tick: TradeTick | null,
  previous: LiveBars | null,
): LiveBars {
  const last = rows.at(-1);
  if (!last) return { step, at: 0, bars: rows };
  const prior = previous?.step === step ? previous : null;
  const saved = prior?.bars.at(-1);
  let at = snapshotAt,
    bars = rows;
  if (prior && saved && saved.time === last.time) {
    at = Math.max(prior.at, snapshotAt);
    bars = [
      ...rows.slice(0, -1),
      {
        ...last,
        high: Math.max(last.high, saved.high),
        low: Math.min(last.low, saved.low),
        close: prior.at > snapshotAt ? saved.close : last.close,
      },
    ];
  } else if (prior && saved && saved.time === last.time + step) {
    // A new candle may begin between REST polls. Keep its developing OHLC.
    const completed = prior.bars.at(-2);
    const tail =
      completed?.time === last.time && snapshotAt < saved.time * 1000
        ? completed
        : last;
    bars = [...rows.slice(0, -1), tail, saved];
    at = prior.at;
  }
  if (tick && tick.at > at) {
    const next = applyQuote(bars, tick, step);
    if (next !== bars) return { step, bars: next, at: tick.at };
  }
  return { step, at, bars };
}
export function average(bars: Bar[], period: number, step: number) {
  let sum = 0,
    n = 0;
  return bars.map((bar, i) => {
    if (i > 0 && bar.time - bars[i - 1].time !== step) {
      n = 0;
      sum = 0;
    }
    n++;
    sum += bar.close;
    if (n > period) sum -= bars[i - period].close;
    return n >= period ? sum / period : null;
  });
}
export function kstTime(seconds: number) {
  return new Date((seconds + 9 * 3600) * 1000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}
