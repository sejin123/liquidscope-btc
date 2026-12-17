import initial from "./initial.json";
import { env } from "cloudflare:workers";
import {
  SOURCE,
  normalize,
  report,
  problem,
  classify,
  dayOf,
  canCollect,
  type Attempt,
  type Daily,
  type Snapshot,
} from "../../../lib/market";

export const dynamic = "force-dynamic";
const fields =
  "day, queried_at AS queriedAt, source_at AS sourceAt, source_url AS sourceUrl, unit, total, long, short, count";
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
async function read(request: Request, manual = false) {
  const db = env.DB;
  if (!db) return reply(report(null, [], "storage"), 503);
  const date = new URL(request.url).searchParams.get("day");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return reply({ error: "date" }, 400);
  const load = async () => {
    const q =
      "SELECT " +
      fields +
      ", evidence FROM observations " +
      (date ? "WHERE day = ?" : "ORDER BY day DESC LIMIT 1");
    const stmt = db.prepare(q);
    const row = await (date ? stmt.bind(date) : stmt).first<
      Daily & { evidence: string }
    >();
    return row
      ? ({ ...row, evidence: JSON.parse(row.evidence) } as Snapshot)
      : null;
  };
  const list = async () =>
    (
      await db
        .prepare(
          "SELECT " + fields + " FROM observations ORDER BY day DESC LIMIT 365",
        )
        .all<Daily>()
    ).results;
  const save = async (value: Snapshot) => {
    await db
      .prepare(
        `INSERT INTO observations (day, queried_at, source_at, source_url, unit, total, long, short, count, evidence)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day) DO UPDATE SET queried_at=excluded.queried_at, source_at=excluded.source_at, source_url=excluded.source_url,
      unit=excluded.unit, total=excluded.total, long=excluded.long, short=excluded.short, count=excluded.count, evidence=excluded.evidence
      WHERE excluded.queried_at > observations.queried_at AND excluded.source_at >= observations.source_at`,
      )
      .bind(
        value.day,
        value.queriedAt,
        value.sourceAt,
        value.sourceUrl,
        value.unit,
        value.total,
        value.long,
        value.short,
        value.count,
        JSON.stringify(value.evidence),
      )
      .run();
  };
  let current: Snapshot | null = null,
    history: Daily[] = [];
  try {
    [current, history] = await Promise.all([load(), list()]);
    // A real, immutable first observation captured by the project during setup.
    // Never assign the current date to an archived response.
    if (!date && !current && !history.length) {
      await save(normalize(initial.evidence, initial.queriedAt));
      [current, history] = await Promise.all([load(), list()]);
    }
    if (date)
      return current ? reply(current) : reply({ error: "missing" }, 404);
    const now = Date.now();
    // Only a fixed public URL can populate shared records. No caller-supplied payload is accepted.
    // The daily slot opens at 09:10 KST (00:10 UTC), once per KST calendar day.
    if (!manual || !canCollect(now, current?.day)) {
      const attempts = (
        await db
          .prepare(
            "SELECT day, attempted_at AS attemptedAt, state, attempts FROM collection_attempts ORDER BY day DESC LIMIT 365",
          )
          .all<Attempt>()
      ).results;
      return reply({
        ...report(current, history, "none"),
        attempts,
        checkedAt: new Date(now).toISOString(),
        scope: "shared",
        collectedToday: current?.day === dayOf(now),
      });
    }
    const claim = await db
      .prepare(
        "INSERT INTO collection_window (id,next_at,reason) VALUES (1,?, 'pending') ON CONFLICT(id) DO UPDATE SET next_at=excluded.next_at, reason='pending' WHERE collection_window.next_at<=?",
      )
      .bind(now + 60000, now)
      .run();
    if (!claim.meta.changes) {
      const pending = await db
        .prepare("SELECT next_at,reason FROM collection_window WHERE id=1")
        .first<{ next_at: number; reason: string }>();
      return reply({
        ...report(
          current,
          history,
          pending?.reason === "rate_limit" ? "rate_limit" : "delayed",
        ),
        retryAt: pending?.next_at,
      });
    }
    const attemptDay = dayOf(now);
    const attemptTime = new Date(now).toISOString();
    await db
      .prepare(
        "INSERT INTO collection_attempts(day,attempted_at,state,attempts) VALUES (?,?,'pending',1) ON CONFLICT(day) DO UPDATE SET attempted_at=excluded.attempted_at,state='pending',attempts=collection_attempts.attempts+1",
      )
      .bind(attemptDay, attemptTime)
      .run();
    const finish = (state: Attempt["state"]) =>
      db
        .prepare(
          "UPDATE collection_attempts SET state=? WHERE day=? AND attempted_at=?",
        )
        .bind(state, attemptDay, attemptTime)
        .run();
    let value: Snapshot;
    try {
      const r = await fetch(SOURCE, {
        signal: AbortSignal.timeout(8500),
        headers: {
          Accept: "application/json",
          "User-Agent":
            "LiquidScope/1.0 (academic BTCUSDT dashboard; +https://liquidscope-btc-kr.agreeablecoast3.chatgpt.site)",
        },
      });
      const failure = problem(r.status);
      if (failure !== "none") {
        if (failure === "rate_limit") {
          const wait = Number(r.headers.get("retry-after")) || 60;
          await db
            .prepare(
              "UPDATE collection_window SET next_at=?, reason='rate_limit' WHERE id=1",
            )
            .bind(Date.now() + Math.max(60, wait) * 1000)
            .run();
        }
        throw failure;
      }
      const body = await r.json();
      value = normalize(body, new Date().toISOString());
      if (value.day !== dayOf(now)) throw "delayed";
      if (current && value.sourceAt < current.sourceAt) throw "delayed";
    } catch (e) {
      const fault = classify(e);
      await finish(fault);
      return reply(report(current, history, fault));
    }
    try {
      await save(value);
      await finish("saved");
    } catch {
      await finish("storage");
      return reply(report(current, history, "storage"), 503);
    }
    [current, history] = await Promise.all([load(), list()]);
    return reply(report(current, history, current ? "none" : "storage"));
  } catch {
    return reply(report(current, history, "storage"), 503);
  }
}
export function GET(request: Request) {
  return read(
    request,
    new URL(request.url).searchParams.get("collect") === "1",
  );
}
export function POST(request: Request) {
  return read(request, true);
}
