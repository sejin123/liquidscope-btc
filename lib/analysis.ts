import type { Hour, Attempt, Daily } from "./market";

export type Prices = { byHour: Record<number, number>; last: number };
export type Exchange = { rate: number; updated: number; next: number };
const hour = 3600000;
export const COINBASE =
  "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600";
export const FX = "https://open.er-api.com/v6/latest/USD";
export const WEEK =
  "https://xoomar.com/api/markets/liquidations/history?symbol=BTCUSDT&limit=192";
export function parsePrices(input: unknown, now: number): Prices {
  if (!Array.isArray(input)) throw "schema";
  const byHour: Record<number, number> = {};
  for (const row of input) {
    if (
      !Array.isArray(row) ||
      !Number.isSafeInteger(row[0]) ||
      row[0] <= 0 ||
      row[0] % 3600 !== 0 ||
      !Number.isFinite(row[4]) ||
      row[4] <= 0
    )
      throw "schema";
    const slot = row[0] * 1000;
    if (slot + hour <= now) byHour[slot] = row[4];
  }
  const last = Math.max(...Object.keys(byHour).map(Number));
  if (!Number.isFinite(last)) throw "schema";
  if (now - last > 4 * hour) throw "delayed";
  return { byHour, last };
}
export function parseFx(input: unknown, now: number): Exchange {
  const f = input as {
    result?: string;
    base_code?: string;
    rates?: { KRW?: number };
    time_last_update_unix: number;
    time_next_update_unix: number;
  };
  const rate = f?.rates?.KRW;
  if (
    f?.result !== "success" ||
    f.base_code !== "USD" ||
    !rate ||
    !Number.isFinite(rate) ||
    rate <= 0 ||
    !Number.isSafeInteger(f.time_last_update_unix) ||
    !Number.isSafeInteger(f.time_next_update_unix)
  )
    throw "schema";
  const updated = f.time_last_update_unix * 1000,
    next = f.time_next_update_unix * 1000;
  if (updated > now + 60000 || next <= updated) throw "schema";
  if (now - updated > 72 * hour) throw "delayed";
  return { rate, updated, next };
}
export function mergeHours(recent: Hour[], older: Hour[] = []) {
  const end = Date.parse(recent[recent.length - 1].hour);
  const all = new Map<number, Hour>();
  for (const h of [...older, ...recent]) {
    const t = Date.parse(h.hour);
    if (t <= end && t > end - 192 * hour) all.set(t, h);
  }
  return all;
}
export function surgeAt(rows: Map<number, Hour>, t: number, threshold: number) {
  const item = rows.get(t);
  if (!item) return null;
  let sum = 0;
  for (let i = 1; i <= 24; i++) {
    const h = rows.get(t - i * hour);
    if (!h) return null;
    sum += Math.round(h.totalUsd * 10000);
  }
  if (sum === 0) return null;
  const units = Math.round(item.totalUsd * 10000);
  return {
    item,
    avg: sum / (24 * 10000),
    ratio: (units * 24) / sum,
    hit: units * 24 >= sum * threshold,
  };
}
export type Spike = {
  at: number; // UTC seconds at the start of the hourly source record
  bar: number;
  index: number;
  side: "long" | "short" | "both";
  ratio: number;
  item: Hour;
  avg: number;
};

// A sub-hourly marker anchors the aggregate at its final candle. Never map
// missing bars to a neighbouring trade, even if the renderer would do so.
export function chartSpikes(
  rows: Map<number, Hour>,
  threshold: number,
  step: number,
  bars: readonly { time: number }[],
  now: number,
) {
  const index = new Map(bars.map((b, i) => [b.time, i]));
  const events: Spike[] = [];
  const byBar = new Map<number, Spike>();
  let comparable = 0;
  for (const time of [...rows.keys()].sort((a, b) => a - b)) {
    if (time % hour !== 0 || time + hour > now) continue;
    const at = time / 1000;
    const bar = step < 3600 ? at + 3600 - step : Math.floor(at / step) * step;
    const i = index.get(bar);
    if (i === undefined) continue;
    const sample = surgeAt(rows, time, threshold);
    if (!sample) continue;
    comparable++;
    if (!sample.hit) continue;
    const { ratio, avg, item } = sample;
    const side =
      item.longUsd > item.shortUsd
        ? "long"
        : item.longUsd < item.shortUsd
          ? "short"
          : "both";
    const event: Spike = { at, bar, index: i, ratio, avg, item, side };
    events.push(event);
    if ((byBar.get(bar)?.ratio ?? 0) <= ratio) byBar.set(bar, event);
  }
  return { events, byBar, comparable };
}
// Stronger nearby spikes get first choice of label space. All dots remain visible.
export function labeledSpikes(
  events: Spike[],
  spacing: number,
  selected: number | null,
) {
  const picked: Spike[] = [];
  for (const e of [...events].sort(
    (a, b) =>
      Number(b.at === selected) - Number(a.at === selected) ||
      b.ratio - a.ratio,
  )) {
    if (
      !picked.some(
        (p) =>
          (p.side === "long") === (e.side === "long") &&
          Math.abs(p.index - e.index) * spacing < 70,
      )
    )
      picked.push(e);
  }
  return new Set(picked.map((e) => e.at));
}
export function heatLevel(n: number) {
  if (n === 0) return 0;
  return (
    [10000, 100000, 500000, 1000000, 5000000, 10000000].filter((v) => n >= v)
      .length + 1
  );
}
export function amount(value: number, rate: number | null, places = 0) {
  const digits = rate ? 0 : places;
  return (
    (rate ? "₩" : "$") +
    (value * (rate || 1)).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  );
}
export function compact(value: number, rate: number | null) {
  const n = Math.abs(value * (rate || 1));
  const divs: [number, string][] = rate
    ? [
        [1e12, "조"],
        [1e8, "억"],
        [1e4, "만"],
      ]
    : [
        [1e9, "B"],
        [1e6, "M"],
        [1e3, "K"],
      ];
  const pair = divs.find((d) => n >= d[0]);
  return (
    (rate ? "₩" : "$") +
    (pair
      ? Number((n / pair[0]).toFixed(2)).toLocaleString("en-US") + pair[1]
      : Math.round(n).toLocaleString("en-US"))
  );
}
export const dayStates = {
  saved: "저장 완료",
  failed: "수집 실패",
  pending: "수집 중",
  missing: "미수집",
  scheduled: "예정",
  before: "수집 시작 전",
} as const;
export function dayState(
  day: string,
  now: number,
  first: string,
  record: Daily | undefined,
  attempt: Attempt | undefined,
  scheduledTime: string,
): keyof typeof dayStates {
  if (record) return "saved";
  if (attempt) {
    if (attempt.state === "pending")
      return now - Date.parse(attempt.attemptedAt) < 120000
        ? "pending"
        : "missing";
    if (attempt.state !== "saved") return "failed";
  }
  if (day < first) return "before";
  if (Date.parse(day + "T" + scheduledTime + ":00+09:00") > now)
    return "scheduled";
  return "missing";
}
export function nextRun(now: number, day: string, at: string) {
  const due = Date.parse(day + "T" + at + ":00+09:00");
  return new Date(due > now ? due : due + 24 * hour).toISOString();
}
