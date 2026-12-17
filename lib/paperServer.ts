import {
  history,
  quarters,
  rules,
  ticker,
  type HistoryData,
  type Rules,
  type Tick,
} from "./derivatives.ts";
import {
  begin,
  advance,
  pause,
  model,
  validPreferences,
  leverageLabel,
  HOUR,
  QUARTER,
  REPLAY_QUARTERS,
  type Preferences,
  type Book,
} from "./ai.ts";

type Feed = { h: HistoryData; rules: Rules; tick: Tick };
type Loader = () => Promise<Feed>;
export type Command = {
  action: "start" | "pause" | "resume" | "replace" | "settings";
  revision: string | null;
  prefs?: Preferences;
};
type Stored = {
  owner: string;
  account: string;
  revision: string;
  snapshot: string;
  updated: number;
  cursor: number;
};
type Heartbeat = {
  hour: number;
  status: string;
  checked: number;
  next: number;
};
const boundary = () => Math.floor(Date.now() / 1000 / QUARTER) * QUARTER;
export class PaperError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
const conflict = () =>
  new PaperError(
    "계좌가 다른 화면이나 서버에서 갱신됐습니다. 새 상태를 확인해 주세요.",
    409,
  );

export async function loadMarket(count = REPLAY_QUARTERS): Promise<Feed> {
  const ctrl = new AbortController();
  try {
    const spec = await rules(ctrl.signal);
    const [h, tick, fast] = await Promise.all([
      history(ctrl.signal, 62, spec.interval, true),
      ticker(ctrl.signal),
      quarters(ctrl.signal, count),
    ]);
    return { h: { ...h, quarters: fast }, rules: spec, tick };
  } catch (e) {
    const code =
      e instanceof Error ? e.message.match(/HTTP [0-9]{3}/)?.[0] : "";
    throw new PaperError(
      "서버가 Bybit 시세와 펀딩 이력을 확인할 수 없습니다." +
        (code ? " (" + code + ")" : ""),
      503,
    );
  } finally {
    ctrl.abort();
  }
}
async function current(load: Loader) {
  const feed = await load();
  if (
    feed.h.end !== Math.floor(boundary() / HOUR) * HOUR ||
    (feed.h.quarters &&
      (feed.h.quarters.end !== boundary() ||
        feed.h.quarters.opening.time !== boundary())) ||
    feed.h.opening?.time !== feed.h.end ||
    Math.abs(feed.tick.at - Date.now()) > 90000
  )
    throw new PaperError("최신 시세가 확인된 후 다시 시도해 주세요.", 503);
  return feed;
}
const row = (db: D1Database, owner: string) =>
  db
    .prepare("SELECT * FROM paper_accounts WHERE owner=?")
    .bind(owner)
    .first<Stored>();
const snapshot = (b: Book) => JSON.stringify({ ...b, deals: [] });
function bookOf(r: { snapshot: string }): Book {
  return JSON.parse(r.snapshot);
}
async function full(db: D1Database, r: { snapshot: string; account: string }) {
  const trades = await db
    .prepare("SELECT payload FROM paper_trades WHERE account=? ORDER BY opened")
    .bind(r.account)
    .all<{ payload: string }>();
  return {
    ...bookOf(r),
    deals: trades.results.map(
      (t) => JSON.parse(t.payload) as Book["deals"][number],
    ),
  };
}

export async function clockState(db: D1Database) {
  return await db
    .prepare("SELECT hour,checked,status,next FROM paper_clock WHERE id=1")
    .first<Heartbeat>();
}
export async function account(db: D1Database, owner: string) {
  const [r, clock] = await Promise.all([row(db, owner), clockState(db)]);
  const archives = r
    ? (
        await db
          .prepare(
            "SELECT account,archived FROM paper_archives WHERE owner=? ORDER BY archived DESC",
          )
          .bind(owner)
          .all<{ account: string; archived: number }>()
      ).results
    : [];
  return {
    book: r ? await full(db, r) : null,
    revision: r?.revision ?? null,
    updated: r?.updated ?? null,
    archives,
    clock,
  };
}
export async function archive(db: D1Database, owner: string, id: string) {
  const r = await db
    .prepare(
      "SELECT account,snapshot FROM paper_archives WHERE owner=? AND account=?",
    )
    .bind(owner, id)
    .first<{ account: string; snapshot: string }>();
  return r ? full(db, r) : null;
}

// All derived inserts are gated by the winning revision, atomically with the update.
// No client can submit a position, a past fill, a market response or a P&L.
async function commit(
  db: D1Database,
  owner: string,
  old: Stored | null,
  b: Book,
  frozen?: Book,
) {
  const revision = crypto.randomUUID(),
    now = Date.now(),
    previous = old?.account;
  const id = previous && !frozen ? previous : crypto.randomUUID();
  const args = [
    id,
    revision,
    snapshot(b),
    b.cursor,
    Number(b.running || !!b.active),
    now,
    owner,
  ];
  const commands = [
    old
      ? db
          .prepare(
            "UPDATE paper_accounts SET account=?,revision=?,snapshot=?,cursor=?,enabled=?,updated=? WHERE owner=? AND revision=?",
          )
          .bind(...args, old.revision)
      : db
          .prepare(
            "INSERT OR IGNORE INTO paper_accounts(account,revision,snapshot,cursor,enabled,updated,owner) VALUES(?,?,?,?,?,?,?)",
          )
          .bind(...args),
  ];
  if (frozen && previous) {
    commands.push(
      db
        .prepare(
          "INSERT INTO paper_archives (account,owner,snapshot,archived) SELECT ?,owner,?,? FROM paper_accounts WHERE owner=? AND revision=?",
        )
        .bind(previous, snapshot(pause(frozen)), now, owner, revision),
    );
  }
  const trades = frozen?.deals ?? b.deals;
  const key = frozen ? previous! : id;
  if (trades.length)
    commands.push(
      db
        .prepare(
          `INSERT INTO paper_trades (id,account,opened,payload)
 SELECT ? || ':' || json_extract(j.value,'$.start'), ?, CAST(json_extract(j.value,'$.start')*1000 AS INTEGER),j.value
 FROM json_each(?) j WHERE EXISTS(SELECT 1 FROM paper_accounts WHERE owner=? AND revision=?)`,
        )
        .bind(key, key, JSON.stringify(trades), owner, revision),
    );
  const [write] = await db.batch(commands);
  return !!write.meta.changes;
}
function note(b: Book, title: string, message: string) {
  b.events = [{ at: Date.now() / 1000, title, message }, ...b.events].slice(
    0,
    60,
  );
}
export async function change(
  db: D1Database,
  owner: string,
  cmd: Command,
  load: Loader = loadMarket,
) {
  if (
    !cmd ||
    !["start", "pause", "resume", "replace", "settings"].includes(cmd.action) ||
    Object.keys(cmd).some((k) => !["action", "revision", "prefs"].includes(k))
  )
    throw new PaperError("지원하지 않는 요청입니다.");
  const { action, prefs } = cmd;
  if (
    ["start", "replace", "settings"].includes(action)
      ? !validPreferences(prefs)
      : prefs !== undefined
  )
    throw new PaperError("가상 자금과 배율을 확인하세요.");
  const old = await row(db, owner);
  if (
    (old?.revision ?? null) !== cmd.revision ||
    !!old === (action === "start")
  )
    throw conflict();
  const prior = old ? bookOf(old) : null;
  let book: Book, frozen: Book | undefined;
  if (action === "pause" && prior) {
    book = pause(prior);
    note(
      book,
      "신규 진입 중지",
      book.active
        ? "보유 포지션은 종료 시점까지 관리합니다."
        : "새 거래를 기다립니다.",
    );
  } else if (action === "settings" && prior && prefs) {
    if (prior.prefs.seed !== prefs.seed)
      throw new PaperError("시작 자금 변경은 새 계좌에서만 가능합니다.");
    book = prior;
    if ((prior.running || prior.active) && prior.cursor < boundary()) {
      const f = await current(load);
      book = advance(f.h, f.rules, prior);
    }
    book = { ...book, prefs };
    note(
      book,
      "배율 설정 변경",
      "다음 진입부터 적용할 배율은 " + leverageLabel(prefs) + "입니다.",
    );
  } else {
    const { h, rules, tick } = await current(load);
    if (action === "resume" && prior) {
      if (prior.running) throw conflict();
      book = begin(h, rules, tick, prior);
    } else if (prefs && (action === "start" || action === "replace")) {
      if (prior)
        frozen =
          h.end - prior.cursor > 30 * 24 * HOUR
            ? prior
            : advance(h, rules, prior);
      book = begin(h, rules, tick, undefined, prefs);
    } else throw conflict();
  }
  if (!(await commit(db, owner, old, book, frozen))) throw conflict();
  return account(db, owner);
}

// A wake-up has no authority over an account. Only a stored owner opt-in or
// remaining position, the server clock and the fixed Bybit feed can advance it.
export async function runClock(db: D1Database, load: Loader = loadMarket) {
  const now = Date.now(),
    hour = boundary();
  const lease = now + 90000;
  const claim = await db
    .prepare(
      `INSERT INTO paper_clock(id,hour,next,checked,status) VALUES(1,?,?,?,'pending')
 ON CONFLICT(id) DO UPDATE SET hour=excluded.hour,next=excluded.next,checked=excluded.checked,status='pending'
 WHERE paper_clock.next<=? OR paper_clock.hour<excluded.hour`,
    )
    .bind(hour, lease, now, now)
    .run();
  if (!claim.meta.changes) {
    const s = await clockState(db);
    return {
      status: s?.status === "ok" && s.hour === hour ? "ok" : "busy",
      hour,
      checked: s?.checked,
      next: s?.next,
    };
  }
  let status = "ok",
    reason = "";
  try {
    const batch = await db
      .prepare(
        "SELECT * FROM paper_accounts WHERE enabled=1 AND cursor<? ORDER BY cursor DESC LIMIT 40",
      )
      .bind(hour)
      .all<Stored>();
    // Most runs need just one page per series. Extend history after an outage.
    const oldest = Math.min(hour, ...batch.results.map((r) => r.cursor));
    const count = Math.min(
      REPLAY_QUARTERS,
      Math.max(900, Math.ceil((hour - oldest) / QUARTER) + 750),
    );
    const { h, rules } = await current(
      load === loadMarket ? () => loadMarket(count) : load,
    );
    if ((h.quarters?.end ?? h.end) !== hour)
      throw new PaperError("다음 마감 시세로 재확인합니다.", 503);
    const predict = model(h);
    const fast = h.quarters ? model(h.quarters) : undefined;
    let handled = 0;
    for (const r of batch.results) {
      try {
        const b = bookOf(r);
        if (!b.running && !b.active) continue;
        const next = advance(h, rules, b, predict, undefined, fast);
        if (!(await commit(db, r.owner, r, next))) status = "retry";
        else handled++;
      } catch {
        status = "retry";
      }
    }
    if (batch.results.length === 40 && handled > 0) status = "more";
  } catch (e) {
    status = "retry";
    reason = e instanceof PaperError ? e.message : "시세를 다시 확인합니다.";
  }
  const checked = Date.now(),
    next =
      status === "ok"
        ? (hour + QUARTER) * 1000
        : status === "more"
          ? checked
          : checked + 60000;
  await db
    .prepare(
      "UPDATE paper_clock SET next=?,checked=?,status=? WHERE id=1 AND hour=? AND next=?",
    )
    .bind(next, checked, status, hour, lease)
    .run();
  return { status, hour, checked, next, ...(reason ? { reason } : {}) };
}
