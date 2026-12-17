export const paperUpdated = "liquidscope:paper-updated";
const period = 900_000,
  grace = 15_000;

// One wake-up timer per dashboard tab, independent of the selected view.
// The server owns the clock lease, all account data and all trading decisions.
export function startQuarterClock() {
  const controller = new AbortController();
  let timer: number,
    active = false,
    backoff = grace,
    due = 0;
  function schedule() {
    if (controller.signal.aborted || active) return;
    window.clearTimeout(timer);
    const now = Date.now();
    const ready = Math.floor(Math.max(now, due) / period) * period + grace;
    timer = window.setTimeout(wake, Math.max(0, ready - now, due - now));
  }

  async function wake() {
    if (controller.signal.aborted || active) return;
    if (Date.now() < due || Date.now() % period < grace) return schedule();
    if (window.navigator.onLine === false) return;
    active = true;
    try {
      const res = await fetch("/api/paper/clock", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(40000),
        ]),
      });
      if (!res.ok) throw Error();
      const { hour, status, next } = (await res.json()) as {
        hour: number;
        status: string;
        next: number;
      };
      if (controller.signal.aborted) return;
      if (!Number.isFinite(next) || !Number.isFinite(hour)) throw Error();
      if (status === "ok" || status === "more") {
        backoff = grace;
        due =
          status === "ok"
            ? Math.max(next, hour * 1000 + period) + grace
            : Math.max(next, Date.now() + 1500);
        // A slow request or clock skew must not turn a stale reply into a tight loop.
        if (due <= Date.now()) due = Date.now() + grace;
        window.dispatchEvent(new Event(paperUpdated));
      } else {
        due = Math.max(next, Date.now() + backoff);
        backoff = Math.min(120000, backoff * 2);
      }
    } catch {
      due = Date.now() + backoff;
      backoff = Math.min(120000, backoff * 2);
    } finally {
      active = false;
      schedule();
    }
  }

  function resume() {
    if (!document.hidden) schedule();
  }
  schedule();
  window.addEventListener("online", schedule);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", resume);
  return () => {
    controller.abort();
    window.clearTimeout(timer);
    window.removeEventListener("online", schedule);
    window.removeEventListener("pageshow", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
