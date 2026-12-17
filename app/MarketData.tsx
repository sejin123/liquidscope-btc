"use client";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  COINBASE,
  FX,
  WEEK,
  parseFx,
  parsePrices,
  amount,
  compact,
  mergeHours,
  type Prices,
  type Exchange,
} from "../lib/analysis";
import {
  classify,
  errors,
  HOUR,
  kst,
  normalize,
  problem,
  type Fault,
  type Hour,
  type Snapshot,
} from "../lib/market";
import { ChevronDown } from "lucide-react";

type Feed<T> = {
  data: T | null;
  checked: number;
  error?: Fault;
  busy?: boolean;
};
const start = { data: null, checked: 0, busy: true };
const cacheKey = "liquidscope-extra-";
function getCache<T>(id: string, check: (data: T) => boolean): Feed<T> {
  try {
    const stored = JSON.parse(localStorage.getItem(cacheKey + id) || "null");
    if (
      stored &&
      stored.checked > 0 &&
      stored.checked <= Date.now() + 60000 &&
      check(stored.data)
    )
      return stored;
  } catch {}
  return start;
}
const waiting = new Map<string, Promise<unknown>>();
async function remote(url: string) {
  const res = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(9000),
  });
  const fault = problem(res.status);
  if (fault !== "none") throw fault;
  return res.json();
}
function usePublic<T>(
  id: string,
  url: string,
  parse: (o: unknown, n: number) => T,
  validate: (v: T) => boolean,
  expiry: (v: T, t: number) => number,
  stamp: number,
  enabled: boolean,
) {
  const [state, setState] = useState<Feed<T>>(start);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const prior = getCache<T>(id, validate);
    const now = Date.now();
    if (prior.data && expiry(prior.data, prior.checked) > now) {
      setState(prior);
      return;
    }
    setState({ ...prior, busy: true });
    let task = waiting.get(url);
    if (!task) {
      task = remote(url).finally(() => waiting.delete(url));
      waiting.set(url, task);
    }
    task
      .then((raw) => {
        const checked = Date.now(),
          data = parse(raw, checked);
        const item = { data, checked };
        try {
          localStorage.setItem(cacheKey + id, JSON.stringify(item));
        } catch {}
        if (!cancelled) setState(item);
      })
      .catch((ex) => {
        if (!cancelled)
          setState({ ...prior, busy: false, error: classify(ex) });
      });
    return () => {
      cancelled = true;
    };
  }, [stamp, enabled, id, url]);
  return state;
}
function useFeeds(stamp: number, enabled: boolean, s?: Snapshot | null) {
  const [wantsWon, setWon] = useState(false);
  const [threshold, choose] = useState(3);
  useEffect(() => {
    try {
      setWon(localStorage.getItem("liquidscope-unit") === "KRW");
      const t = Number(localStorage.getItem("liquidscope-alert"));
      if ([2, 3, 5].includes(t)) choose(t);
    } catch {}
  }, []);
  function setCurrency(won: boolean) {
    setWon(won);
    try {
      localStorage.setItem("liquidscope-unit", won ? "KRW" : "USD");
    } catch {}
  }
  function setThreshold(t: number) {
    choose(t);
    try {
      localStorage.setItem("liquidscope-alert", String(t));
    } catch {}
  }
  const price = usePublic<Prices>(
    "coinbase",
    COINBASE,
    parsePrices,
    (p) =>
      !!p?.byHour &&
      Number.isFinite(p.last) &&
      Object.values(p.byHour).every((n) => Number.isFinite(n) && n > 0),
    (p, t) => Math.max(t + 60000, p.last + 2 * HOUR + 30000),
    stamp,
    enabled,
  );
  const fx = usePublic<Exchange>(
    "krw",
    FX,
    parseFx,
    (x) =>
      !!x &&
      Number.isFinite(x.rate) &&
      x.rate > 0 &&
      Number.isFinite(x.next) &&
      Number.isFinite(x.updated) &&
      Date.now() - x.updated < 72 * HOUR,
    (x, t) => Math.max(t + HOUR, x.next),
    stamp,
    enabled,
  );
  const week = usePublic<Hour[]>(
    "week",
    WEEK,
    (raw, now) =>
      normalize(raw, new Date(now).toISOString(), false, true).evidence.data,
    (d) =>
      Array.isArray(d) &&
      d.length > 0 &&
      d.every(
        (v) =>
          v.symbol === "BTCUSDT" &&
          Number.isFinite(v.totalUsd) &&
          typeof v.hour === "string",
      ),
    (_, t) => t + HOUR,
    stamp,
    enabled,
  );
  const rows = useMemo(
    () =>
      s
        ? mergeHours(s.evidence.data, week.data || [])
        : week.data?.length
          ? mergeHours(week.data)
          : new Map<number, Hour>(),
    [s, week.data],
  );
  const won = wantsWon && !!fx.data;
  const rate = won ? fx.data!.rate : null;
  return {
    fx,
    week,
    price,
    rows,
    rate,
    won,
    setCurrency,
    wantsWon,
    threshold,
    setThreshold,
    cash: (v: number, d = 0) => amount(v, rate, d),
    short: (v: number) => compact(v, rate),
    unit: won ? "KRW" : "USD",
  };
}
type Feeds = ReturnType<typeof useFeeds>;
const Context = createContext<Feeds | null>(null);
export const useMarket = () => useContext(Context)!;
export function MarketData({
  stamp,
  enabled,
  s,
  children,
}: {
  stamp: number;
  enabled: boolean;
  s?: Snapshot | null;
  children: ReactNode;
}) {
  const feeds = useFeeds(stamp, enabled, s);
  return <Context.Provider value={feeds}>{children}</Context.Provider>;
}
export function Currency() {
  const { won, fx, setCurrency } = useMarket();
  return (
    <div role="group" aria-label="표시 통화" className="seg currency">
      <button aria-pressed={!won} onClick={() => setCurrency(false)}>
        USD
      </button>
      <button
        aria-pressed={won}
        disabled={!fx.data}
        title={
          fx.data
            ? "참고 환율로 원화 환산"
            : fx.error
              ? "환율 조회 실패"
              : "환율 조회 중"
        }
        onClick={() => setCurrency(true)}
      >
        KRW
      </button>
    </div>
  );
}
export function FxNote() {
  const { fx, won } = useMarket();
  if (!fx.data && fx.error)
    return (
      <div className="fxNote">
        일일 환율을 가져오지 못해 USD로 표시합니다. {errors[fx.error][0]}
      </div>
    );
  if (!won || !fx.data) return null;
  return (
    <div className="fxNote">
      <span>
        1 USD = ₩
        {fx.data.rate.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 10,
        })}
      </span>{" "}
      · {kst(fx.data.updated).slice(0, 16).replace("T", " ")} KST{" "}
      {fx.error ? "마지막으로 확인된 " : ""}참고 환율로 모든 기간 환산
    </div>
  );
}
export function Threshold({
  label = "청산 급증 기준",
}: { label?: string } = {}) {
  const { threshold, setThreshold } = useMarket();
  return (
    <label className="threshold">
      <select
        aria-label={label}
        value={threshold}
        onChange={(e) => setThreshold(+e.target.value)}
      >
        {[2, 3, 5].map((t) => (
          <option key={t} value={t}>
            기준 {t}배
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </label>
  );
}
