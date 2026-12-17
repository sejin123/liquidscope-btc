"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  LocateFixed,
  ChartCandlestick,
  ChevronDown,
  Circle,
  Square,
} from "lucide-react";
import type { Book } from "../lib/ai";
import { marginReturn } from "../lib/returns";
import { tradePoints } from "../lib/tradeMarks";
import { kstTime, type Bar, type Interval } from "../lib/candles";
import { net, sign } from "../lib/perp";
import type { Tick } from "../lib/derivatives";
import type { PlotNav } from "./CandlePlot";
import { color, num, signed, sideName } from "./PerpRecords";
import { usePaper } from "./usePaper";
import { useMarket } from "./MarketData";

export type TradeSource = {
  book: Book | null;
  replay: boolean;
  switchView: (replay: boolean) => void;
  locate: { start: number; step: Interval } | null;
};
const when = (time: number) => kstTime(time).slice(5, 16);
export function useTradeLayer(
  bars: Bar[],
  step: Interval,
  choose: (s: Interval) => void,
  nav: RefObject<PlotNav | null>,
  market: boolean,
  source?: TradeSource,
) {
  const [shown, toggle] = useState(!!source);
  const enabled = !!source || market;
  const visible = enabled && shown;
  const { server, problem } = usePaper(market && visible);
  const book = source ? source.book : server?.book;
  const [guides, draw] = useState(true);
  const [chosen, pick] = useState<number | null>(null);
  const [seek, request] = useState<{ start: number; step?: Interval } | null>(
    null,
  );
  const [move, moveTo] = useState<{ bar: number } | null>(null);
  const [missing, miss] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const replay = !!source?.replay;
  const events = useMemo(
    () => tradePoints(visible && book ? book : null, bars, step),
    [book, bars, step, visible],
  );
  const selected = book?.deals.find((d) => d.start === chosen) ?? null;
  const active = selected ? null : book?.active;
  const start = selected?.start ?? active?.start ?? null;
  const available = useMemo(
    () => Array.from(new Set(events.map((v) => v.start))).reverse(),
    [events],
  );
  const levels = useMemo(
    () =>
      visible && guides
        ? selected
          ? { ...selected, liquidation: null }
          : (active?.p ?? null)
        : null,
    [visible, guides, selected, active],
  );
  const select = useCallback((start: number | null) => {
    pick(start);
    miss(false);
    draw(true);
  }, []);
  const reset = () => {
    select(null);
    request(null);
    nav.current?.reset();
  };
  const locate = useCallback(
    (start: number) => {
      select(start);
      toggle(true);
      request({ start });
    },
    [select],
  );
  useEffect(() => {
    select(null);
    request(null);
    nav.current?.reset();
  }, [replay, book?.started, select, nav]);
  const target = source?.locate;
  useEffect(() => {
    if (!target) return;
    select(target.start);
    toggle(true);
    request(target);
    root.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [target, select]);
  useEffect(() => {
    if (!seek || !visible || (seek.step && step !== seek.step)) return;
    const point = events.find(
      (e) => e.start === seek.start && e.kind === "entry",
    );
    if (point) {
      moveTo({ bar: point.bar });
      request(null);
      return;
    }
    if (step !== 3600) {
      request({ start: seek.start, step: 3600 });
      choose(3600);
      return;
    }
    miss(true);
    request(null);
  }, [seek, events, visible, step, choose, nav]);
  const outside =
    start !== null &&
    !events.some((e) => e.start === start && e.kind === "entry");
  const tradeMarks = useMemo(
    () => (visible ? { events, selected: start, select } : undefined),
    [events, start, select, visible],
  );
  return {
    outside,
    step,
    move,
    enabled,
    visible,
    toggle,
    root,
    source,
    replay,
    tradeMarks,
    levels,
    guides,
    draw,
    book,
    active,
    selected,
    available,
    select,
    start,
    locate,
    missing,
    reset,
    issue: source
      ? null
      : problem || (!server ? "서버 계좌를 확인하고 있습니다." : null),
  };
}
type Layer = ReturnType<typeof useTradeLayer>;
export function TradeHeader({ layer: l }: { layer: Layer }) {
  const { source, visible } = l;
  if (!l.enabled) return null;
  return (
    <div className="tradeHead">
      <div className="tradeTitle">
        {source && (
          <h2>
            <ChartCandlestick size={18} />
            AI 매매 차트
          </h2>
        )}
        <button
          className="tradeEye"
          onClick={() => l.toggle(!visible)}
          aria-pressed={visible}
          aria-label="AI 매매 표시"
        >
          {visible ? <Eye size={16} /> : <EyeOff size={16} />} AI 매매{" "}
          {visible ? "표시 중" : "표시"}
        </button>
      </div>
      {source ? (
        <div className="aiModes" role="group" aria-label="차트 거래 내역">
          <button
            aria-pressed={!l.replay}
            onClick={() => {
              l.toggle(true);
              source.switchView(false);
            }}
          >
            내 계좌
          </button>
          <button
            aria-pressed={l.replay}
            onClick={() => {
              l.toggle(true);
              source.switchView(true);
            }}
          >
            30일 재생
          </button>
        </div>
      ) : (
        <a href="#ai" className="tradeLink">
          AI 모의매매 열기
        </a>
      )}
    </div>
  );
}
export function TradeStatus({
  layer: l,
  tick,
}: {
  layer: Layer;
  tick?: Tick | null;
}) {
  const { cash } = useMarket();
  if (!l.visible) return null;
  const { book, selected: d, active: a, available, start } = l;
  if (!book)
    return (
      <div className="tradeRow">
        {l.issue ||
          (l.replay
            ? "과거 거래를 계산하고 있습니다."
            : "모의 계좌를 시작하면 여기에 진입·종료 내역이 표시됩니다.")}
      </div>
    );
  const p = d ?? a?.p;
  const current = d ?? a;
  const partial = current?.partial;
  const reviews = current?.reviews ?? [];
  const pnl = d
    ? d.pnl
    : a && tick
      ? net(sign(a.p.side), a.p.entry, tick.price, a.p.fee, 0) * a.p.quantity -
        a.paid
      : null;
  return (
    <div className="tradePanel">
      <div className="tradeTools">
        <div className="tradeLegend">
          <span className="up">
            <ArrowUp size={15} />롱 진입
          </span>
          <span className="down">
            <ArrowDown size={15} />숏 진입
          </span>
          <span className="tradePartial">
            <Circle size={9} fill="currentColor" />
            부분 익절
          </span>
          <span>
            <Square size={9} fill="currentColor" />
            종료
          </span>
        </div>
        <div className="tradeActions">
          {!!available.length && (
            <label className="fSelect">
              <select
                aria-label="차트에서 거래 선택"
                value={
                  start !== null && available.includes(start)
                    ? String(start)
                    : ""
                }
                onChange={(e) =>
                  e.target.value ? l.locate(+e.target.value) : l.reset()
                }
              >
                <option value="">
                  {l.replay ? "재생 거래" : "내 거래"} {available.length}건
                </option>
                {available.map((t) => {
                  const trade = book.deals.find((v) => v.start === t);
                  const order = trade ?? book.active?.p;
                  return (
                    order && (
                      <option value={t} key={t}>
                        {when(t)} · {sideName(order.side)} {order.leverage}× ·{" "}
                        {trade?.reason ?? "보유 중"}
                      </option>
                    )
                  );
                })}
              </select>
              <ChevronDown size={14} />
            </label>
          )}
          {start !== null && (
            <button
              onClick={() => l.locate(start)}
              aria-label="진입 시점으로 이동"
            >
              <LocateFixed size={14} />
              진입 시점
            </button>
          )}
          {d && (
            <button onClick={l.reset}>
              {book.active ? "보유 중 보기" : "최근으로"}
            </button>
          )}
          {p && !l.guides && (
            <button onClick={() => l.draw(true)}>가격선 표시</button>
          )}
        </div>
      </div>
      <div className="tradeRow" aria-live="off">
        <b className="tradeBadge">
          {l.replay
            ? "과거 재생"
            : d
              ? "종료 거래"
              : a
                ? "보유 중"
                : book.running
                  ? "관망 중"
                  : "중지됨"}
        </b>
        {p && start !== null ? (
          <>
            <b className={p.side === "long" ? "up" : "down"}>
              {sideName(p.side)} {p.leverage}×
            </b>
            <span>
              {when(start)} 진입 · {partial ? (d ? "최초 " : "잔여 ") : ""}
              {num(d ? d.qty : a!.p.quantity, 3)} BTC
            </span>
            {d && (
              <span>
                {when(d.end)} {d.reason} · {cash(d.exit, 2)}
              </span>
            )}
            {pnl !== null && (
              <b className={color(pnl)}>
                {d
                  ? partial
                    ? "총 순손익"
                    : "순손익"
                  : partial
                    ? "잔여 평가 손익"
                    : "평가 손익"}{" "}
                {signed(pnl)} USDT
                {d && <> · 초기 증거금 대비 {marginReturn(d, d)}</>}
              </b>
            )}
          </>
        ) : (
          <span>
            {available.length
              ? "차트의 거래 표시를 누르면 해당 거래의 가격과 손익을 볼 수 있습니다."
              : l.replay || book.deals.length
                ? "현재 봉 구간에 표시할 거래가 없습니다."
                : "아직 체결된 모의 거래가 없습니다."}
          </span>
        )}
      </div>
      {partial && p && (
        <div className="tradeRow tradeSlice">
          <b className="tradePartial">
            <Circle size={9} fill="currentColor" /> 부분 익절
          </b>
          <span>
            {when(partial.at)} · {cash(partial.price, 2)} ·{" "}
            {num(partial.qty, 3)} BTC
          </span>
          <b className={color(partial.pnl)}>
            실현 손익 {signed(partial.pnl)} USDT · 익절분 증거금 대비{" "}
            {marginReturn(p, partial)}
            {d && " (총 순손익에 포함)"}
          </b>
        </div>
      )}
      {current && reviews.length > 0 && (
        <details className="tradeReviews" key={start}>
          <summary>
            <ChevronDown size={14} />
            보유 중 AI 판단 {reviews.length}건
          </summary>
          {current.initialStop != null && current.initialProfit != null && (
            <p>
              진입 당시 손절가 {cash(current.initialStop, 2)} · 익절가{" "}
              {cash(current.initialProfit, 2)}
            </p>
          )}
          <ol>
            {reviews.map((r, i) => (
              <li key={i}>
                <b>
                  {when(r.at)} · {r.title}
                </b>
                <span>{r.message}</span>
                <span>
                  손절가 {cash(r.stop, 2)} · 익절가 {cash(r.profit, 2)}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {(l.issue || l.outside) && (
        <div className="tradeIssue">
          {l.issue ||
            (l.missing || l.step === 3600
              ? "진입 시점이 현재 불러온 1시간봉 범위 밖입니다."
              : "진입 시점이 현재 봉 범위 밖에 있습니다. ‘진입 시점’을 누르면 1시간봉으로 이동합니다.")}
        </div>
      )}
    </div>
  );
}
