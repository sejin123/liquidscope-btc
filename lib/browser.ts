import {
  SOURCE,
  normalize,
  summary,
  report,
  dayOf,
  classify,
  problem,
  type Result,
  type Snapshot,
  type Daily,
} from "./market";
const key = "liquidscope:history:2";
let memory: Snapshot[] = [];
let memoryOnly = false;
let nextRead = 0;
function localRows(): Snapshot[] {
  if (memoryOnly) return memory;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(parsed)) return memory;
    return parsed
      .map((row) => ({
        ...normalize(row.evidence, row.queriedAt),
        device: true,
      }))
      .filter((row) => row.day <= dayOf(Date.now()));
  } catch {
    return memory;
  }
}
export function deviceRecord(d: Daily) {
  return localRows().find(
    (x) => x.day === d.day && x.queriedAt === d.queriedAt,
  );
}
function save(s: Snapshot) {
  memory = [s, ...localRows().filter((q) => q.day !== s.day)].slice(0, 180);
  try {
    localStorage.setItem(key, JSON.stringify(memory));
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
}
export function merge(
  shared: Result | null,
  local: Snapshot[],
  fault?: ReturnType<typeof classify>,
): Result {
  const byDate = new Map((shared?.history || []).map((d) => [d.day, d]));
  let current = shared?.current || null;
  for (const row of local) {
    const other = byDate.get(row.day);
    if (!other || row.queriedAt > other.queriedAt)
      byDate.set(row.day, summary(row));
    if (!current || row.queriedAt > current.queriedAt) current = row;
  }
  return report(
    current,
    [...byDate.values()].sort((a, b) => b.day.localeCompare(a.day)),
    fault || "none",
  );
}
export async function readShared() {
  const response = await fetch("/api/market", {
    cache: "no-store",
    signal: AbortSignal.timeout(8500),
  });
  if (!response.ok) throw "storage";
  const d: Result = await response.json();
  if (!Array.isArray(d.history) || !d.current) throw "storage";
  return d;
}
async function readLive(manual: boolean) {
  const cached = localRows()[0];
  if (
    cached &&
    dayOf(Date.now()) === cached.day &&
    Date.now() - Date.parse(cached.queriedAt) < (manual ? 8000 : 60000)
  )
    return cached;
  if (Date.now() < nextRead) throw "rate_limit";
  const r = await fetch(SOURCE, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(8500),
  });
  const failure = problem(r.status);
  if (failure === "rate_limit")
    nextRead =
      Date.now() +
      1000 * Math.max(60, Number(r.headers.get("retry-after")) || 60);
  if (failure !== "none") throw failure;
  const raw = await r.json();
  const s = { ...normalize(raw, new Date().toISOString()), device: true };
  if (cached && s.sourceAt < cached.sourceAt) throw "delayed";
  return s;
}
export async function readDashboard(
  manual: boolean,
  prior: Result | null,
  keepShared: (s: Result) => void,
) {
  if (!navigator.onLine) throw "offline";
  const [publicRead, live] = await Promise.allSettled([
    readShared(),
    readLive(manual),
  ]);
  const shared = publicRead.status === "fulfilled" ? publicRead.value : prior;
  if (publicRead.status === "fulfilled") keepShared(publicRead.value);
  if (live.status === "rejected")
    return merge(shared, localRows(), classify(live.reason));
  if (shared?.current && live.value.sourceAt < shared.current.sourceAt)
    return merge(shared, localRows(), "delayed");
  save(live.value);
  return merge(
    shared,
    localRows(),
    publicRead.status === "rejected" || memoryOnly ? "storage" : undefined,
  );
}
