import auth from "../fixtures/aleph-t04/fixtures/auth-401.json" with { type: "json" };
import d1a from "../fixtures/aleph-t04/fixtures/normal-d1-a.json" with { type: "json" };
import d1b from "../fixtures/aleph-t04/fixtures/normal-d1-b.json" with { type: "json" };
import d2 from "../fixtures/aleph-t04/fixtures/normal-d2.json" with { type: "json" };
import offline from "../fixtures/aleph-t04/fixtures/offline.json" with { type: "json" };
import rate from "../fixtures/aleph-t04/fixtures/rate-429.json" with { type: "json" };
import recover from "../fixtures/aleph-t04/fixtures/recover-d2.json" with { type: "json" };
import schema from "../fixtures/aleph-t04/fixtures/schema-break.json" with { type: "json" };
import timeout from "../fixtures/aleph-t04/fixtures/timeout.json" with { type: "json" };
import { dayBefore, dayOf, problem } from "./market.ts";

// The public JSON files are the only inputs. Their expected results are
// assertions for the tests and are never used to construct state.
export const fixtures = {
  "T04-NORMAL-D1-A": d1a,
  "T04-NORMAL-D1-B": d1b,
  "T04-NORMAL-D2": d2,
  "T04-TIMEOUT": timeout,
  "T04-AUTH-401": auth,
  "T04-RATE-429": rate,
  "T04-OFFLINE": offline,
  "T04-SCHEMA-BREAK": schema,
  "T04-RECOVER-D2": recover,
} as const;
export type FixtureId = keyof typeof fixtures;
export const failures = [
  "T04-TIMEOUT",
  "T04-AUTH-401",
  "T04-RATE-429",
  "T04-OFFLINE",
  "T04-SCHEMA-BREAK",
] as const satisfies readonly FixtureId[];
export type ErrorCode =
  | "none"
  | "timeout"
  | "auth"
  | "rate_limit"
  | "offline"
  | "schema_error";
export type Reading = {
  signal_id: string;
  normalized_value: number;
  unit: string;
  source_name: string;
  source_url: string;
  source_time: string | null;
  fetched_at: string;
  record_timezone: "Asia/Seoul";
  record_date: string;
};
export type Row = Reading & { record_id: string };
export type Step = {
  fixture_id: FixtureId;
  freshness: "fresh" | "stale";
  error_code: ErrorCode;
  row_count: number;
  stored_value: number | null;
  delta: number | null;
  record_id: string | null;
};
export type State = {
  fixture_id: FixtureId | null;
  freshness: Step["freshness"] | null;
  error_code: ErrorCode;
  rows: Row[];
  current: Row | null;
  delta: number | null;
  retry_after: number | null;
  log: Step[];
};

export function empty(): State {
  return {
    fixture_id: null,
    freshness: null,
    error_code: "none",
    rows: [],
    current: null,
    delta: null,
    retry_after: null,
    log: [],
  };
}

function timestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) &&
    Number.isFinite(Date.parse(value))
  );
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= max;
}
function isReading(value: unknown): value is Reading {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 9)
    return false;
  const p = value as Partial<Reading>;
  return (
    text(p.signal_id, 100) &&
    /^[a-z0-9][a-z0-9._-]*$/.test(p.signal_id) &&
    Number.isFinite(p.normalized_value) &&
    text(p.unit, 24) &&
    text(p.source_name, 120) &&
    typeof p.source_url === "string" &&
    p.source_url.startsWith("https://") &&
    URL.canParse(p.source_url) &&
    (p.source_time === null || timestamp(p.source_time)) &&
    timestamp(p.fetched_at) &&
    p.record_timezone === "Asia/Seoul" &&
    p.record_date === dayOf(p.fetched_at)
  );
}

function read(id: FixtureId): Reading | Exclude<ErrorCode, "none"> {
  const { transport: t, payload } = fixtures[id];
  if (t.mode === "offline") return "offline";
  if (t.mode === "timeout" || t.delay_ms > t.deadline_ms) return "timeout";
  if (t.mode !== "http" || t.status === null) return "schema_error";
  const cause = problem(t.status);
  if (cause === "denied") return "auth";
  if (cause === "rate_limit" || cause === "timeout") return cause;
  if (cause !== "none" || !isReading(payload)) return "schema_error";
  return payload;
}

export function replay(state: State, id: FixtureId): State {
  if (!Object.hasOwn(fixtures, id) || fixtures[id].fixture_id !== id)
    throw Error("공식 T04 자료에 없는 입력입니다.");
  const result = read(id);
  let { rows, current, delta } = state;
  let error_code: ErrorCode = "none";
  let retry_after: number | null = null;
  if (typeof result === "string") {
    error_code = result;
    const { headers } = fixtures[id].transport;
    if (result === "rate_limit" && "retry-after" in headers) {
      const seconds = Number(headers["retry-after"]);
      if (Number.isSafeInteger(seconds) && seconds >= 0) retry_after = seconds;
    }
  } else {
    // Replace a whole daily row, including an explicitly absent source time.
    const record_id = "demo-" + result.signal_id + "-" + result.record_date;
    current = { ...result, record_id };
    rows = [...rows.filter((r) => r.record_id !== record_id), current].sort(
      (a, b) => a.record_date.localeCompare(b.record_date),
    );
    const yesterday = dayBefore(result.record_date);
    const prior = rows.find(
      (r) =>
        r.signal_id === result.signal_id &&
        r.unit === result.unit &&
        r.record_date === yesterday,
    );
    delta = prior ? result.normalized_value - prior.normalized_value : null;
  }
  const status = {
    fixture_id: id,
    freshness: error_code === "none" ? ("fresh" as const) : ("stale" as const),
    error_code,
    delta,
  };
  const step: Step = {
    ...status,
    row_count: rows.length,
    stored_value: current?.normalized_value ?? null,
    record_id: current?.record_id ?? null,
  };
  return { ...status, current, rows, retry_after, log: [...state.log, step] };
}

export function start(): State {
  return replay(replay(empty(), "T04-NORMAL-D1-A"), "T04-NORMAL-D1-B");
}
