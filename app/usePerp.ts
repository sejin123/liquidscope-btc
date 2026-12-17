"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import { ticker, ratio, rules, klines, previousRate } from "../lib/derivatives";
import { crossed, sign, net, type Position } from "../lib/perp";
import type { Interval } from "../lib/candles";

type Feed<T> = { data?: T; error?: string; loading?: boolean };
function useQuery<T extends { at?: number; time?: number }>(
  load: (signal: AbortSignal) => Promise<T>,
  period: number,
  enabled: boolean,
  refresh: number,
) {
  const [state, set] = useState<Feed<T>>({});
  useEffect(() => {
    if (!enabled) return;
    const a = new AbortController();
    let running = false;
    async function run() {
      if (document.hidden || running || a.signal.aborted) return;
      running = true;
      set((old) => ({ ...old, loading: true }));
      try {
        const data = await load(a.signal);
        if (!a.signal.aborted)
          set((old) => {
            const prior = old.data;
            if (
              prior?.at &&
              data.at &&
              prior.at > data.at &&
              (!("step" in prior) ||
                ("step" in data && prior.step === data.step))
            ) {
              return { ...old, loading: false };
            }
            return { data };
          });
      } catch (e) {
        if (!a.signal.aborted)
          set((old) => ({
            data: old.data,
            error:
              e instanceof Error && e.message.startsWith("Bybit")
                ? e.message
                : "Bybit 응답이 지연되거나 연결할 수 없습니다.",
          }));
      } finally {
        running = false;
      }
    }
    void run();
    const id = setInterval(run, period);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("online", run);
    return () => {
      a.abort();
      clearInterval(id);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("online", run);
    };
  }, [load, period, enabled, refresh]);
  return state;
}
export function useFutures(step: Interval, refresh: number) {
  const load = useCallback((s: AbortSignal) => klines(s, step), [step]);
  const candles = useQuery(load, 20000, true, refresh);
  const risk = useQuery(rules, 300000, true, refresh);
  const split = useQuery(ratio, 120000, true, refresh);
  const now = Date.now();
  const closed =
    candles.data?.step === step &&
    candles.data.start === Math.floor(now / 1000 / step) * step &&
    now - candles.data.at < 50000 &&
    !candles.error
      ? candles.data
      : null;
  const spec =
    !risk.error && risk.data && now - risk.data.at < 650000 ? risk.data : null;
  const settled = useQuery(previousRate, 60000, true, refresh);
  return { candles, closed, risk, spec, split, settled };
}
type Watch = {
  id: string;
  label: string;
  price: number;
  last: number;
  at: number;
  hit?: number;
};
type Paper = {
  id: string;
  side: Position["side"];
  at: number;
  entry: number;
  quantity: number;
  leverage: number;
  fee: number;
  next: number;
  exit?: number;
  end?: number;
  funding?: number;
  pnl?: number;
};
type Ledger = { watches: Watch[]; papers: Paper[] };
const empty: Ledger = { watches: [], papers: [] };
const key = "ls-btc-perp-notes-v1";
function readLedger(): Ledger {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (
      Array.isArray(saved?.watches) &&
      Array.isArray(saved?.papers) &&
      saved.watches.every(
        (v: Watch) =>
          v &&
          typeof v.label === "string" &&
          v.price > 0 &&
          v.last > 0 &&
          v.at > 0,
      ) &&
      saved.papers.every(
        (v: Paper) => v && v.entry > 0 && v.quantity > 0 && v.at > 0,
      )
    )
      return saved;
  } catch {}
  return empty;
}
export function useLedger(inSuite: boolean) {
  const [book, set] = useState<Ledger>(empty);
  const [ready, boot] = useState(false);
  const [memory, volatile] = useState(false);
  const [notice, notify] = useState("");
  const [refresh, force] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    set(readLedger());
    boot(true);
    const sync = (e: StorageEvent) => {
      if (e.key === key) set(readLedger());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const waiting = book.watches.filter((w) => !w.hit);
  const feed = useQuery(
    ticker,
    inSuite ? 2000 : 6000,
    inSuite || waiting.length > 0,
    refresh,
  );
  const tick =
    !feed.error &&
    feed.data &&
    Date.now() - feed.data.at < 25000 &&
    feed.data.next > Date.now()
      ? feed.data
      : null;
  function save(next: Ledger) {
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      volatile(false);
    } catch {
      volatile(true);
    }
  }
  useEffect(() => {
    if (!tick || !ready || !waiting.length || last.current >= tick.at) return;
    last.current = tick.at;
    const messages: string[] = [];
    const watches = book.watches.map((w) => {
      if (w.hit || w.at > tick.at) return w;
      const hit = crossed(w.last, tick.price, w.price) ? tick.at : undefined;
      if (hit)
        messages.push(
          w.label + " " + w.price.toLocaleString("en-US") + " USDT 도달",
        );
      return { ...w, last: tick.price, hit };
    });
    if (messages.length) notify(messages.join(" · "));
    if (
      watches.some(
        (w, i) =>
          w.last !== book.watches[i].last || w.hit !== book.watches[i].hit,
      )
    )
      save({ ...book, watches });
  }, [tick, ready, book]);
  function watch(label: string, price: number) {
    if (!tick || !ready || !Number.isFinite(price) || price <= 0) return;
    if (waiting.some((w) => w.price === price))
      return notify("같은 가격의 알림이 이미 대기 중입니다.");
    const w = {
      label,
      price,
      id: crypto.randomUUID(),
      last: tick.price,
      at: tick.at,
      hit: price === tick.price ? tick.at : undefined,
    };
    save({ ...book, watches: [w, ...book.watches] });
    notify(
      label +
        " " +
        price.toLocaleString("en-US") +
        " USDT " +
        (w.hit ? "도달" : "알림 등록"),
    );
  }
  function paper(p: Position) {
    if (!tick || !ready) return;
    const { entry, quantity, fee, leverage, side } = p;
    const rec = {
      entry,
      quantity,
      leverage,
      fee,
      side,
      at: Date.now(),
      next: tick.next,
      id: crypto.randomUUID(),
    };
    save({ ...book, papers: [rec, ...book.papers] });
    notify("입력한 조건으로 모의 포지션을 일지에 기록했습니다.");
  }
  function close(id: string, exit: number, funding: number) {
    if (!(exit > 0) || !Number.isFinite(exit) || !Number.isFinite(funding))
      return;
    save({
      ...book,
      papers: book.papers.map((v) =>
        v.id === id && !v.end
          ? {
              ...v,
              end: Date.now(),
              exit,
              funding,
              pnl:
                net(sign(v.side), v.entry, exit, v.fee, 0) * v.quantity -
                funding,
            }
          : v,
      ),
    });
    notify("종료 손익을 기록했습니다.");
  }
  function remove(id: string) {
    save({
      watches: book.watches.filter((w) => w.id !== id),
      papers: book.papers.filter((v) => v.id !== id),
    });
  }
  return {
    refresh,
    retry: () => force((n) => n + 1),
    feed,
    tick,
    book,
    waiting,
    notice,
    notify,
    watch,
    paper,
    close,
    remove,
    ready,
    memory,
  };
}
export type LedgerState = ReturnType<typeof useLedger>;
