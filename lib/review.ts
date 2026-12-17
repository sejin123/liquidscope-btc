import {
  HOUR,
  SCALE,
  SOURCE,
  change,
  type Daily,
  type Snapshot,
} from "./market.ts";

type Pair = [Daily, Daily];
type Verification = {
  ok: boolean;
  checks: [boolean, boolean];
  totals: [number, number];
  delta: number | null;
};

// Reject locale-dependent dates. All observations must explicitly declare a zone.
function instant(value: string) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    )
  )
    return NaN;
  const day = value.slice(0, 10);
  const midnight = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(midnight) &&
    new Date(midnight).toISOString().startsWith(day)
    ? Date.parse(value)
    : NaN;
}

function publicDay(row: Daily) {
  if (
    !row ||
    (row.device !== undefined && row.device !== false) ||
    row.sourceUrl !== SOURCE ||
    row.unit !== "USD" ||
    ("evidence" in row && (row as Snapshot).evidence?.source !== "xoomar.com")
  )
    return false;
  const queried = instant(row.queriedAt),
    source = instant(row.sourceAt);
  return (
    Number.isFinite(queried) &&
    source % HOUR === 0 &&
    queried >= source &&
    queried - source <= 4 * HOUR &&
    new Date(queried + 9 * HOUR).toISOString().slice(0, 10) === row.day &&
    [row.long, row.short, row.total, row.count].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    )
  );
}

function consecutive(older: Daily, newer: Daily) {
  return (
    Date.parse(newer.day) - Date.parse(older.day) === 24 * HOUR &&
    instant(newer.sourceAt) >= instant(older.sourceAt)
  );
}

export function pairs(history: Daily[]): Pair[] {
  const byDay = new Map<string, Daily | null>();
  for (const row of history) {
    if (!publicDay(row)) continue;
    // Do not silently choose between multiple public records for the same date.
    byDay.set(row.day, byDay.has(row.day) ? null : row);
  }
  const days = [...byDay.values()]
    .filter((row): row is Daily => !!row)
    .sort((a, b) => b.day.localeCompare(a.day));
  const result: Pair[] = [];
  for (let i = 1; i < days.length; i++)
    if (consecutive(days[i], days[i - 1])) result.push([days[i], days[i - 1]]);
  return result;
}

// Independently reconstruct the latest 24 hourly buckets from public evidence.
// Do not call normalize() or sum(), nor substitute a stored total on failure.
function rebuild(s: Snapshot) {
  const rows = s?.evidence?.data;
  if (!Array.isArray(rows) || rows.length < 24 || rows.length > 48) return null;
  const last = instant(s.evidence.updatedAt);
  let total = 0,
    long = 0,
    short = 0,
    count = 0;
  for (let i = 0; i < rows.length; i++) {
    const h = rows[i];
    if (
      !h ||
      h.symbol !== "BTCUSDT" ||
      last % HOUR !== 0 ||
      instant(h.hour) !== last - (rows.length - 1 - i) * HOUR ||
      !Number.isSafeInteger(h.count) ||
      h.count < 0 ||
      ![h.totalUsd, h.longUsd, h.shortUsd, h.maxSingleUsd].every(
        (v) =>
          Number.isFinite(v) &&
          v >= 0 &&
          Number.isSafeInteger(Math.round(v * SCALE)),
      )
    )
      return null;
    const t = Math.round(h.totalUsd * SCALE),
      l = Math.round(h.longUsd * SCALE),
      r = Math.round(h.shortUsd * SCALE);
    if (Math.abs(l + r - t) > 1) return null;
    if (i >= rows.length - 24) {
      total += t;
      long += l;
      short += r;
      count += h.count;
    }
  }
  return [total, long, short, count].every(Number.isSafeInteger)
    ? { total, long, short, count }
    : null;
}

function inspect(row: Daily, s: Snapshot) {
  const raw = rebuild(s);
  const valid =
    !!raw &&
    publicDay(row) &&
    publicDay(s) &&
    row.day === s.day &&
    row.queriedAt === s.queriedAt &&
    row.sourceAt === s.sourceAt &&
    s.sourceAt === s.evidence.updatedAt &&
    (["total", "long", "short", "count"] as const).every(
      (key) => raw[key] === s[key] && s[key] === row[key],
    );
  return { valid, total: raw?.total ?? NaN };
}

export function verifyPair(
  pair: Pair,
  snaps: [Snapshot, Snapshot],
): Verification {
  const a = inspect(pair?.[0], snaps?.[0]),
    b = inspect(pair?.[1], snaps?.[1]);
  const delta = b.total - a.total;
  const ok =
    a.valid &&
    b.valid &&
    pair.length === 2 &&
    snaps.length === 2 &&
    consecutive(pair[0], pair[1]) &&
    delta === change(pair[1], pair);
  return {
    ok,
    checks: [a.valid, b.valid],
    totals: [a.total, b.total],
    delta: ok ? delta : null,
  };
}
