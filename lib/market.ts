export const SOURCE =
  "https://xoomar.com/api/markets/liquidations/history?symbol=BTCUSDT&limit=48";
export const HOUR = 3600000;
export const SCALE = 10000;
export type Hour = {
  hour: string;
  symbol: string;
  longUsd: number;
  shortUsd: number;
  totalUsd: number;
  count: number;
  maxSingleUsd: number;
};
export type Evidence = { data: Hour[]; updatedAt: string; source: string };
export type Daily = {
  device?: boolean;
  day: string;
  queriedAt: string;
  sourceAt: string;
  sourceUrl: string;
  unit: string;
  long: number;
  short: number;
  total: number;
  count: number;
};
export type Snapshot = Daily & { evidence: Evidence };
export const errors = {
  timeout: [
    "응답 지연",
    "제한 시간 안에 응답이 오지 않았습니다. 잠시 후 다시 시도하세요.",
  ],
  denied: [
    "접근 거부",
    "외부 데이터 제공처가 요청을 거부했습니다(401/403). 공개 API의 접근 상태를 확인하세요.",
  ],
  rate_limit: [
    "호출 한도 초과",
    "제공처의 요청 한도에 도달했습니다(429). 제한 시간이 지난 뒤 다시 시도하세요.",
  ],
  offline: [
    "오프라인",
    "네트워크에 연결할 수 없습니다. 연결을 확인하고 다시 시도하세요.",
  ],
  schema: [
    "응답 형식 변경",
    "시간별 데이터의 형식이나 항목 수가 달라졌습니다. API 문서를 확인한 뒤 다시 시도하세요.",
  ],
  upstream: [
    "제공처 오류",
    "데이터 제공처에서 오류가 발생했습니다. 잠시 후 다시 시도하세요.",
  ],
  delayed: [
    "집계 지연",
    "시간별 집계가 늦어지고 있습니다. 다음 집계가 공개되면 다시 시도하세요.",
  ],
  storage: [
    "저장소 오류",
    "저장된 기록을 확인할 수 없습니다. 잠시 후 다시 시도하세요.",
  ],
} as const;
export type Fault = keyof typeof errors;
export type Attempt = {
  day: string;
  attemptedAt: string;
  state: Fault | "pending" | "saved";
  attempts: number;
};
export type Result = {
  attempts?: Attempt[];
  checkedAt?: string;
  current: Snapshot | null;
  history: Daily[];
  error_code: Fault | "none";
  status: "fresh" | "stale" | "error";
};
export function kst(value: string | number) {
  return new Date(new Date(value).getTime() + 9 * HOUR).toISOString();
}
export function dayOf(value: string | number) {
  return kst(value).slice(0, 10);
}
export const COLLECTION_TIME_KST = "09:10";
export function canCollect(now: number, lastDay?: string) {
  const local = kst(now);
  return (
    local.slice(0, 10) !== lastDay && local.slice(11, 16) >= COLLECTION_TIME_KST
  );
}
export function dayBefore(day: string) {
  return new Date(Date.parse(day + "T00:00:00Z") - 24 * HOUR)
    .toISOString()
    .slice(0, 10);
}
export function change(row: Daily, history: Daily[]) {
  const prev = history.find((x) => x.day === dayBefore(row.day));
  return prev ? row.total - prev.total : null;
}
export function roundUnits(v: number) {
  return Math.round(v * SCALE);
}
export function sum(
  rows: Hour[],
  k: "totalUsd" | "shortUsd" | "longUsd" | "count",
) {
  return rows.reduce(
    (a, h) => a + (k === "count" ? h[k] : roundUnits(h[k])),
    0,
  );
}
export function problem(code: number): Fault | "none" {
  if (code === 401 || code === 403) return "denied";
  if (code === 429) return "rate_limit";
  if (code === 408 || code === 504) return "timeout";
  return code >= 200 && code < 300 ? "none" : "upstream";
}
export function classify(e: unknown): Fault {
  if (typeof e === "string" && Object.prototype.hasOwnProperty.call(errors, e))
    return e as Fault;
  if (e instanceof Error && ["AbortError", "TimeoutError"].includes(e.name))
    return "timeout";
  if (e instanceof SyntaxError) return "schema";
  return "offline";
}
export function normalize(
  data: unknown,
  queriedAt: string,
  mock = false,
  extended = false,
): Snapshot {
  const j = data as Evidence;
  if (
    !j ||
    !Array.isArray(j.data) ||
    j.data.length < 24 ||
    j.data.length > (extended ? 192 : 48) ||
    typeof j.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(j.updatedAt)) ||
    j.source !== (mock ? "synthetic" : "xoomar.com")
  )
    throw "schema";
  const rows = j.data.slice();
  for (const h of rows) {
    if (
      !h ||
      h.symbol !== "BTCUSDT" ||
      typeof h.hour !== "string" ||
      !Number.isFinite(Date.parse(h.hour)) ||
      Date.parse(h.hour) % HOUR !== 0 ||
      !Number.isSafeInteger(h.count) ||
      h.count < 0 ||
      ![h.totalUsd, h.longUsd, h.shortUsd, h.maxSingleUsd].every(
        (x) =>
          typeof x === "number" &&
          Number.isFinite(x) &&
          x >= 0 &&
          Number.isSafeInteger(roundUnits(x)),
      ) ||
      Math.abs(
        roundUnits(h.longUsd) + roundUnits(h.shortUsd) - roundUnits(h.totalUsd),
      ) > 1
    )
      throw "schema";
  }
  rows.sort((a, b) => Date.parse(a.hour) - Date.parse(b.hour));
  if (
    rows.some(
      (r, i) => i > 0 && Date.parse(r.hour) === Date.parse(rows[i - 1].hour),
    )
  )
    throw "schema";
  const current = rows.slice(-24);
  if (
    current.some(
      (h, i) =>
        i > 0 && Date.parse(h.hour) - Date.parse(current[i - 1].hour) !== HOUR,
    )
  )
    throw "schema";
  const last = Date.parse(current[23].hour);
  if (last > Date.parse(queriedAt) || Date.parse(j.updatedAt) !== last)
    throw "schema";
  if (Date.parse(queriedAt) - last > 4 * HOUR) throw "delayed";
  const total = sum(current, "totalUsd");
  if (!Number.isSafeInteger(total)) throw "schema";
  return {
    day: dayOf(queriedAt),
    queriedAt,
    sourceAt: j.updatedAt,
    sourceUrl: mock ? "synthetic://BTCUSDT" : SOURCE,
    unit: "USD",
    total,
    long: sum(current, "longUsd"),
    short: sum(current, "shortUsd"),
    count: sum(current, "count"),
    evidence: { data: rows, updatedAt: j.updatedAt, source: j.source },
  };
}
export function report(
  current: Snapshot | null,
  history: Daily[],
  code: Fault | "none",
): Result {
  return {
    current,
    history,
    error_code: code,
    status: code === "none" ? "fresh" : current ? "stale" : "error",
  };
}
export function summary(s: Snapshot): Daily {
  const { evidence, ...daily } = s;
  return daily;
}
export function simulate(
  name: string,
  previous?: Result,
  deniedStatus: 401 | 403 = 403,
): Result {
  const sample = (day: number, revision: number) => {
    const queriedAt = new Date(
      Date.UTC(2025, 0, day, 5, revision),
    ).toISOString();
    const data: Hour[] = Array.from({ length: 48 }, (_, i) => {
      const hours = day * 24 + i,
        longUsd = 10000 + ((hours * 1721) % 11) * 4750 + revision * 100,
        shortUsd = 5000 + ((hours * 377) % 13) * 3250;
      return {
        hour: new Date(Date.UTC(2025, 0, day, i - 43)).toISOString(),
        symbol: "BTCUSDT",
        longUsd,
        shortUsd,
        totalUsd: longUsd + shortUsd,
        count: 30 + i,
        maxSingleUsd: 5000,
      };
    });
    return {
      body: { source: "synthetic", data, updatedAt: data[47].hour },
      queriedAt,
    };
  };
  function start() {
    const records = new Map<string, Daily>();
    let latest: Snapshot | null = null;
    for (const revision of [0, 1, 2]) {
      const { body, queriedAt } = sample(1, revision);
      latest = normalize(body, queriedAt, true);
      records.set(latest.day, summary(latest));
    }
    return report(latest, [...records.values()], "none");
  }
  if (name === "reset") return start();
  // Never use a live snapshot or real daily rows as input to the sandbox.
  const sandbox =
    previous?.current?.evidence.source === "synthetic" &&
    previous.current.sourceUrl === "synthetic://BTCUSDT" &&
    previous.history.every((row) => row.sourceUrl === "synthetic://BTCUSDT")
      ? previous
      : start();
  const { current, history } = sandbox;
  if (name === "recover") {
    // The fixture clock stops on day two. Retrying again upserts that same day.
    const { body, queriedAt } = sample(2, 0);
    const next = normalize(body, queriedAt, true);
    return report(
      next,
      [summary(next), ...history.filter((d) => d.day !== next.day)],
      "none",
    );
  }
  try {
    if (name === "timeout") throw new DOMException("timeout", "TimeoutError");
    if (name === "offline") throw new TypeError("Network error");
    if (name === "schema") {
      const { body, queriedAt } = sample(history.length, 3);
      normalize({ ...body, data: { rows: body.data } }, queriedAt, true);
    }
    if (name === "denied" || name === "rate_limit")
      throw problem(name === "denied" ? deniedStatus : 429);
    return sandbox;
  } catch (e) {
    return report(current, history, classify(e));
  }
}
