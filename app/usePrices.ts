"use client";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import {
  product,
  parseQuote,
  candleUrl,
  parseBars,
  sourceStep,
  collectTrade,
  mergeLiveBars,
  type TradeTick,
  type LiveBars,
  mergeBars,
  aggregateBars,
  type Quote,
  type Interval,
  type Bar,
} from "../lib/candles";

async function read(url: string, signal: AbortSignal) {
  const r = await fetch(url, {
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
  });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
function readCache<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem("ls-btc-" + key) || "null");
  } catch {
    return null;
  }
}
function cache(key: string, val: unknown) {
  try {
    localStorage.setItem("ls-btc-" + key, JSON.stringify(val));
  } catch {}
}
type Feed = {
  quote: Quote | null;
  mode: "connecting" | "live" | "poll" | "stale";
};
export function useTicker() {
  const [feed, setFeed] = useState<Feed>({ quote: null, mode: "connecting" });
  const [retry, repeat] = useState(0);
  const lastAccepted = useRef(0);
  useEffect(() => {
    const prior = readCache<Quote>("ticker");
    if (
      prior &&
      Number.isFinite(prior.price) &&
      prior.price > 0 &&
      prior.at <= Date.now() &&
      prior.at > Date.now() - 86400000
    ) {
      setFeed((old) => (old.quote ? old : { quote: prior, mode: "stale" }));
    }
    let socket: WebSocket | null = null,
      active = true,
      latest: Quote | null = null,
      summary: unknown = null,
      lastSummary = 0,
      streamAt = 0,
      lastRest = 0,
      lastConnect = 0,
      lastCache = 0,
      published = 0;
    let pending = false,
      attempts = 0;
    const controller = new AbortController();
    let frame: ReturnType<typeof setTimeout> | undefined;
    const display = (q: Quote, mode: Feed["mode"]) => {
      if (!active || q.at < lastAccepted.current) return;
      lastAccepted.current = q.at;
      latest = collectTrade(latest, q);
      if (frame) clearTimeout(frame);
      const publish = () => {
        if (!active || !latest || document.hidden) return;
        published = Date.now();
        setFeed({ quote: latest, mode });
      };
      const wait = 400 - (Date.now() - published);
      if (wait > 0) frame = setTimeout(publish, wait);
      else publish();
      if (Date.now() - lastCache > 15000) {
        lastCache = Date.now();
        cache("ticker", q);
      }
    };
    async function fallback() {
      if (!active || pending || document.hidden) return;
      pending = true;
      lastRest = Date.now();
      try {
        if (Date.now() - lastSummary > 30000) {
          lastSummary = Date.now();
          void read(product + "/stats", controller.signal)
            .then((stats) => {
              summary = stats;
            })
            .catch(() => {
              summary = null;
            });
        }
        const tick = await read(product + "/ticker", controller.signal);
        if (!active || Date.now() - streamAt < 12000) return;
        const q = parseQuote(tick, Date.now(), summary);
        if (Date.now() - q.at > 35000) throw Error("stale");
        display(q, "poll");
      } catch {
        if (active && Date.now() - streamAt >= 12000)
          setFeed((prev) => ({ ...prev, mode: "stale" }));
      } finally {
        pending = false;
      }
    }
    function stop() {
      const old = socket;
      socket = null;
      if (old) {
        old.onclose = null;
        old.onmessage = null;
        old.onopen = null;
        old.close();
      }
      streamAt = 0;
    }
    function connect() {
      if (document.hidden || !active || socket || !navigator.onLine) return;
      lastConnect = Date.now();
      attempts++;
      try {
        const ws = new WebSocket("wss://ws-feed.exchange.coinbase.com");
        socket = ws;
        ws.onopen = () =>
          ws.send(
            JSON.stringify({
              type: "subscribe",
              product_ids: ["BTC-USD"],
              channels: ["ticker"],
            }),
          );
        ws.onmessage = (e) => {
          if (!active || socket !== ws) return;
          try {
            const tick = JSON.parse(e.data);
            if (tick.type !== "ticker") return;
            const now = Date.now();
            const q = parseQuote(tick, now);
            if (now - q.at > 15000) return;
            streamAt = now;
            attempts = 0;
            display(q, "live");
          } catch {}
        };
        ws.onclose = () => {
          if (socket === ws) {
            socket = null;
            streamAt = 0;
            lastConnect = Date.now();
          }
        };
      } catch {
        socket = null;
      }
    }
    const check = () => {
      if (document.hidden || !navigator.onLine) {
        stop();
        setFeed((old) => ({ ...old, mode: "stale" }));
        return;
      }
      const now = Date.now();
      if (socket && now - Math.max(streamAt, lastConnect) > 35000) stop();
      if (
        !socket &&
        now - lastConnect > Math.min(60000, 3000 * 2 ** Math.min(5, attempts))
      )
        connect();
      if (now - streamAt > 12000 && now - lastRest >= 2500) void fallback();
      if (
        (!latest && now - lastConnect > 9000) ||
        (latest && now - latest.at > 35000)
      )
        setFeed((p) => (p.mode === "stale" ? p : { ...p, mode: "stale" }));
    };
    const visibility = () => {
      lastConnect = 0;
      lastRest = 0;
      check();
    };
    visibility();
    const id = setInterval(check, 3000);
    window.addEventListener("online", visibility);
    window.addEventListener("offline", visibility);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      if (frame) clearTimeout(frame);
      stop();
      controller.abort();
      clearInterval(id);
      window.removeEventListener("online", visibility);
      window.removeEventListener("offline", visibility);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [retry]);
  return { ...feed, retry: () => repeat((n) => n + 1) };
}

export function useLiveBars(
  rows: Bar[] | null,
  step: number,
  snapshotAt: number,
  tick: TradeTick | null,
) {
  const last = useRef<LiveBars | null>(null);
  const live = useMemo(
    () =>
      rows?.length
        ? mergeLiveBars(rows, step, snapshotAt, tick, last.current)
        : null,
    [rows, step, snapshotAt, tick],
  );
  useEffect(() => {
    last.current = live;
  }, [live]);
  return live?.bars ?? null;
}

export function useBars(interval: Interval, quote: Quote | null) {
  const step = sourceStep(interval);
  const [confirmed, setConfirmed] = useState<{
    step: number;
    at: number;
    rows: Bar[];
  } | null>(null);
  const [source, setSource] = useState<{ step: number; items: Bar[] }>({
    step,
    items: [],
  });
  const [pending, setPending] = useState(true);
  const [fault, setFault] = useState(false);
  const [past, setPast] = useState<"ready" | "loading" | "error" | "end">(
    "ready",
  );
  const history = useRef<() => void>(() => {});
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true,
      busy = false,
      loading = false,
      items: Bar[] = [],
      lastLoad = 0;
    const controller = new AbortController();
    const key = "bars-" + step;
    const update = (next: Bar[]) => {
      items = next;
      if (active) setSource({ step, items });
    };
    try {
      const stored = readCache<unknown>(key);
      if (stored) update(parseBars(stored, interval, Date.now()));
      else update([]);
    } catch {
      update([]);
    }
    setPast("ready");
    setConfirmed(null);
    setFault(false);
    setPending(true);
    const load = async () => {
      if (busy || document.hidden || !active) return;
      lastLoad = Date.now();
      const requestedAt = lastLoad;
      busy = true;
      try {
        const rows = parseBars(
          await read(candleUrl(interval), controller.signal),
          interval,
          Date.now(),
        );
        if (!active) return;
        const last = rows.at(-1);
        if (!last || Date.now() / 1000 - last.time > step + 90)
          throw Error("stale");
        update(mergeBars(items, rows));
        setConfirmed({ step, at: requestedAt, rows });
        cache(
          key,
          rows.map((b) => [b.time, b.low, b.high, b.open, b.close, b.volume]),
        );
        setFault(false);
      } catch {
        if (active) setFault(true);
      } finally {
        busy = false;
        if (active) setPending(false);
      }
    };
    history.current = async () => {
      if (!items.length || loading || !active) return;
      loading = true;
      setPast("loading");
      const oldest = items[0].time;
      try {
        const raw = await read(candleUrl(interval, oldest), controller.signal);
        if (!active) return;
        const more = parseBars(raw, interval, Date.now()).filter(
          (t) => t.time < oldest,
        );
        if (more.length) update(mergeBars(more, items));
        setPast(!more.length || items.length >= 3600 ? "end" : "ready");
      } catch {
        if (active) setPast("error");
      } finally {
        loading = false;
      }
    };
    refresh.current = () => {
      setPending(true);
      void load();
    };
    const resume = () => {
      if (!document.hidden && Date.now() - lastLoad > 12000) void load();
    };
    void load();
    const id = setInterval(() => {
      const latest = items.at(-1);
      if (
        Date.now() - lastLoad >= 60000 ||
        (latest && Date.now() / 1000 >= latest.time + step + 3)
      )
        resume();
    }, 5000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      active = false;
      controller.abort();
      clearInterval(id);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [step]);
  const base = source.step === step ? source.items : null;
  const data = useLiveBars(
    base,
    step,
    confirmed?.step === step ? confirmed.at : 0,
    quote && Date.now() - quote.at < 35000 ? quote : null,
  );
  const bars = useMemo(() => {
    if (!data?.length) return [];
    return aggregateBars(data, interval, Date.now());
  }, [data, interval]);
  const earlier = useCallback(() => history.current(), []);
  const closed = useMemo(() => {
    if (!confirmed || confirmed.step !== step) return null;
    const asOf = Math.floor(confirmed.at / 1000 / interval) * interval;
    const complete = confirmed.rows.filter((b) => b.time < asOf);
    return {
      bars: aggregateBars(complete, interval, confirmed.at),
      asOf,
      checked: confirmed.at,
    };
  }, [confirmed, step, interval]);
  return {
    bars,
    closed,
    pending,
    fault,
    past,
    earlier,
    reload: () => refresh.current(),
  };
}
