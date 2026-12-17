"use client";
import { useSpikes, SpikeRail } from "./SpikeRail";
import { useState, useEffect, useRef } from "react";
import {
  ChartCandlestick,
  Calculator,
  ChartLine,
  Maximize2,
  Minimize2,
  Plus,
  Minus,
  RotateCcw,
  RefreshCw,
  History,
  ExternalLink,
  X,
} from "lucide-react";
import {
  intervals,
  kstTime,
  average,
  type Interval,
  type Quote,
} from "../lib/candles";
import { useMarket, FxNote } from "./MarketData";
import { useTicker, useBars } from "./usePrices";
import { CandlePlot, type PlotNav } from "./CandlePlot";
import { Scenarios, useSimulation } from "./Scenarios";
import type { Side } from "../lib/scenarios";

function Percent({ quote }: { quote: Quote | null }) {
  if (!quote?.open) return null;
  const diff = quote.price - quote.open;
  return (
    <b className={diff >= 0 ? "up" : "down"}>
      {diff >= 0 ? "+" : ""}
      {((diff / quote.open) * 100).toFixed(2)}%
    </b>
  );
}
export function PriceShortcut() {
  const { cash } = useMarket();
  const { quote, mode } = useTicker();
  return (
    <a href="#price" className="priceJump" aria-label="BTC 가격 차트 열기">
      <ChartCandlestick size={17} />
      <span>BTC</span>
      {quote && <strong>{cash(quote.price, 2)}</strong>}
      {mode === "stale" ? <span>지연</span> : <Percent quote={quote} />}
      <span className="jumpText">가격 차트</span>
    </a>
  );
}
const qty = (n: number, digits = 2) =>
  n.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
const labels = {
  connecting: "연결 중",
  live: "실시간",
  poll: "주기 조회",
  stale: "연결 지연",
};
export function PriceBoard({
  focusAt,
  planning,
  icon,
}: {
  focusAt: number | null;
  planning: boolean;
  icon: React.ReactNode;
}) {
  const { rows, rate, cash, unit } = useMarket();
  const { quote, mode, retry } = useTicker();
  const [step, setStep] = useState<Interval>(3600);
  const [focus, setFocus] = useState(focusAt);
  const [liq, setLiq] = useState(focusAt !== null);
  const [ma20, show20] = useState(true),
    [ma60, show60] = useState(true);
  const [line, setLine] = useState(false),
    [expanded, expand] = useState(false);
  const [point, inspect] = useState<number | null>(null);
  const { bars, pending, fault, past, earlier, reload, closed } = useBars(
    step,
    quote,
  );
  const fresh = !fault && (mode === "live" || mode === "poll");
  const model = useSimulation(planning, step, closed, quote, fresh);
  const nav = useRef<PlotNav | null>(null);
  const panel = useRef<HTMLElement>(null);
  const latest = bars.at(-1);
  const spikes = useSpikes(bars, step, point, nav, focus);
  const selected = point ?? spikes.selected?.bar ?? focus;
  const index =
    selected !== null ? bars.findIndex((v) => v.time === selected) : -1;
  const i = index < 0 ? bars.length - 1 : index;
  const b = bars[i];
  const up = b && b.close >= b.open;
  const m20 = average(bars, 20, step)[i],
    m60 = average(bars, 60, step)[i];
  const liquidation = step === 3600 && b ? rows.get(b.time * 1000) : null;
  const lastAt = quote ? kstTime(quote.at / 1000) : "";
  const change = quote?.open ? quote.price - quote.open : null;
  const liveBar = b && (b.time + step) * 1000 > Date.now();
  function choose(t: Interval) {
    setStep(t);
    inspect(null);
    if (t !== 3600) {
      setLiq(false);
      setFocus(null);
    }
  }
  function latestView() {
    spikes.clear();
    setFocus(null);
    inspect(null);
    nav.current?.reset();
  }
  function draw(side: Side) {
    const next = model.shown === side ? null : side;
    model.setShown(next);
    if (next) {
      latestView();
      panel.current?.scrollIntoView({ block: "start" });
    }
  }
  useEffect(() => {
    if (!expanded) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    document.addEventListener("keydown", esc);
    panel.current?.querySelector<HTMLButtonElement>(".screenBtn")?.focus();
    return () => document.removeEventListener("keydown", esc);
  }, [expanded]);
  const controls = (
    <div className="zoomTools">
      <button
        onClick={() => nav.current?.zoom(0.72)}
        aria-label="차트 확대"
        title="확대"
      >
        <Plus size={17} />
      </button>
      <button
        onClick={() => nav.current?.zoom(1.4)}
        aria-label="차트 축소"
        title="축소"
      >
        <Minus size={17} />
      </button>
      <button
        onClick={latestView}
        aria-label="최근 가격으로 돌아가기"
        title="최근 가격으로 돌아가기"
      >
        <RotateCcw size={16} />
      </button>
      <button
        className="screenBtn"
        aria-label={expanded ? "전체 화면 닫기" : "차트 전체 화면"}
        title={expanded ? "닫기 (Esc)" : "전체 화면"}
        onClick={() => expand((v) => !v)}
      >
        {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
      </button>
    </div>
  );
  return (
    <div className="prices">
      <div className="assetSummary">
        <div className="assetMain">
          <div className="assetName">
            {icon}
            <h1>비트코인</h1>
            <span className="pair">BTC/USD</span>
            <a
              href="https://www.coinbase.com/price/bitcoin"
              target="_blank"
              rel="noreferrer"
            >
              Coinbase <ExternalLink size={13} />
            </a>
          </div>
          <div className="spotPrice">
            <strong>
              {quote
                ? cash(quote.price, 2)
                : latest
                  ? cash(latest.close, 2)
                  : "—"}
            </strong>
            {quote?.open && (
              <span className={(change ?? 0) >= 0 ? "rise" : "fall"}>
                <Percent quote={quote} />
              </span>
            )}
          </div>
          <div className="quoteStatus">
            <i className={mode} /> {labels[mode]}{" "}
            {quote
              ? lastAt.slice(mode === "stale" ? 5 : 11) + " KST"
              : latest
                ? "· 최근 봉 종가"
                : " "}
            <button
              aria-label="시세 다시 조회"
              title="시세 다시 조회"
              onClick={() => {
                retry();
                reload();
              }}
            >
              <RefreshCw className={pending ? "spin" : ""} size={14} />
            </button>
            <a href={planning ? "#price" : "#spot"} className="planSwitch">
              {planning ? <X size={16} /> : <Calculator size={16} />}
              {planning ? "시뮬레이션 닫기" : "현물 기준 계산"}
            </a>
            <a className="planSwitch" href="#plan">
              롱·숏 선물 계산
            </a>
          </div>
        </div>
        <dl className="dayStats">
          <div>
            <dt>24시간 변동</dt>
            <dd className={change === null ? "" : change >= 0 ? "up" : "down"}>
              {change === null
                ? "—"
                : (change >= 0 ? "+" : "−") + cash(Math.abs(change), 2)}
            </dd>
          </div>
          <div>
            <dt>24시간 고가</dt>
            <dd>{quote?.high ? cash(quote.high, 2) : "—"}</dd>
          </div>
          <div>
            <dt>24시간 저가</dt>
            <dd>{quote?.low ? cash(quote.low, 2) : "—"}</dd>
          </div>
          <div>
            <dt>24시간 거래량</dt>
            <dd>{quote?.volume ? qty(quote.volume) + " BTC" : "—"}</dd>
          </div>
        </dl>
      </div>
      <FxNote />
      {(fault || mode === "stale") && (
        <div role="status" className="quoteWarning">
          {fault ? "캔들을 갱신할 수 없습니다. " : ""}
          {mode === "stale" ? "현재가 연결이 지연되고 있습니다. " : ""}
          마지막으로 확인된 값만 표시합니다.{" "}
          <button
            onClick={() => {
              retry();
              reload();
            }}
          >
            다시 시도
          </button>
        </div>
      )}
      {planning && (
        <Scenarios
          model={model}
          step={step}
          choose={choose}
          spot={fresh ? (quote?.price ?? null) : null}
          draw={draw}
        />
      )}
      <section
        className={"card terminal" + (expanded ? " isWide" : "")}
        ref={panel}
        aria-label="BTC 가격 분석"
      >
        <div className="priceTools">
          {expanded && (
            <div className="miniPrice">
              BTC/USD <b>{quote ? cash(quote.price, 2) : "—"}</b>{" "}
              <Percent quote={quote} />
              <span>{labels[mode]}</span>
            </div>
          )}
          <div className="tfList" role="group" aria-label="봉 간격">
            {intervals.map(([value, label]) => (
              <button
                key={value}
                aria-pressed={value === step}
                onClick={() => choose(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="plotStyles" role="group" aria-label="차트 유형">
            <button
              aria-pressed={!line}
              title="캔들 차트"
              aria-label="캔들 차트"
              onClick={() => setLine(false)}
            >
              <ChartCandlestick size={19} />
            </button>
            <button
              aria-pressed={line}
              title="선 차트"
              aria-label="선 차트"
              onClick={() => setLine(true)}
            >
              <ChartLine size={19} />
            </button>
          </div>
          <div className="maTools">
            <button
              aria-pressed={ma20}
              title="20봉 단순 이동평균"
              onClick={() => show20((t) => !t)}
            >
              <i />
              MA 20
            </button>
            <button
              aria-pressed={ma60}
              title="60봉 단순 이동평균"
              onClick={() => show60((t) => !t)}
            >
              <i />
              MA 60
            </button>
          </div>
          {controls}
        </div>
        {focus !== null && (
          <div className="focusBand">
            <button onClick={() => nav.current?.seek(focus)}>
              <ChartCandlestick size={16} />
              선택한 시간 {kstTime(focus).slice(5, 16)} KST
            </button>
            <button onClick={latestView}>
              최근 시세 <X size={14} />
            </button>
          </div>
        )}
        {model.levels && (
          <div className="guideBar">
            <b>
              {model.levels.side === "long" ? "롱" : "숏"}{" "}
              {model.input.leverage}× · 모의 계산
            </b>
            <span>진입 {cash(model.levels.entry, 2)}</span>
            <span className="up">익절 {cash(model.levels.profit, 2)}</span>
            <span className="down">손절 {cash(model.levels.stop, 2)}</span>
            {!expanded && (
              <button
                onClick={() =>
                  document
                    .querySelector(".simulator")
                    ?.scrollIntoView({ block: "start" })
                }
              >
                조건 수정
              </button>
            )}
            <button
              title="가격선 숨기기"
              aria-label="가격선 숨기기"
              onClick={() => model.setShown(null)}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <SpikeRail layer={spikes} choose={choose} />
        <div className="candleHUD">
          <div className="barRead">
            <strong>
              {b
                ? kstTime(b.time).slice(
                    step === 86400 ? 0 : 5,
                    step === 86400 ? 10 : 16,
                  ) + " KST"
                : "BTC/USD"}{" "}
              {b && (
                <em>
                  {b !== latest ? "과거 봉" : liveBar ? "진행 중" : "최근 봉"}
                </em>
              )}
            </strong>
            {b && (
              <div className={up ? "up" : "down"}>
                {(
                  [
                    ["시", b.open],
                    ["고", b.high],
                    ["저", b.low],
                    ["종", b.close],
                  ] as const
                ).map(([l, v]) => (
                  <span key={l}>
                    <small>{l}</small>
                    {cash(v, 2)}
                  </span>
                ))}
                <b>
                  {up ? "+" : ""}
                  {((b.close / b.open - 1) * 100).toFixed(2)}%
                </b>
              </div>
            )}
          </div>
          <div className="avgRead">
            {latest && (
              <span>
                {fresh && (latest.time + step) * 1000 > Date.now()
                  ? "현재가"
                  : "최근 종가"}{" "}
                <b>{cash(latest.close, 2)}</b>
                {fresh && lastAt && " · " + lastAt.slice(11) + " KST"}
              </span>
            )}
            {ma20 && (
              <span className="fastMA">
                MA 20 <b>{m20 ? cash(m20, 2) : "—"}</b>
              </span>
            )}
            {ma60 && (
              <span className="slowMA">
                MA 60 <b>{m60 ? cash(m60, 2) : "—"}</b>
              </span>
            )}
            <span>
              거래량{" "}
              <b>
                {b?.volume != null
                  ? qty(b.volume, step < 3600 ? 4 : 2) + " BTC"
                  : "—"}
              </b>
            </span>
            <span className="priceUnit">{unit}</span>
          </div>
        </div>
        <div className="canvasWrap">
          {bars.length > 0 ? (
            <CandlePlot
              fitLevels
              spikes={spikes}
              bars={bars}
              rate={rate}
              rows={rows}
              step={step}
              liquidations={liq}
              ma20={ma20}
              ma60={ma60}
              levels={model.levels}
              line={line}
              focus={focus}
              onCursor={inspect}
              nav={nav}
            />
          ) : (
            <div className="chartProblem">
              {pending
                ? "BTC 가격을 불러오는 중입니다."
                : "가격 데이터를 불러올 수 없습니다."}
              {!pending && <button onClick={reload}>다시 시도</button>}
            </div>
          )}
        </div>
        <div className="lowerTools">
          <div className="seg" role="group" aria-label="하단 지표">
            <button aria-pressed={!liq} onClick={() => setLiq(false)}>
              거래량
            </button>
            <button
              aria-pressed={liq}
              title="1시간봉으로 전환해서 롱·숏 청산액 비교"
              onClick={() => {
                choose(3600);
                setLiq(true);
              }}
            >
              청산액 · 1시간
            </button>
          </div>
          {liq ? (
            <div className="liquidLegend">
              {liquidation ? (
                <>
                  <span className="up">롱 {cash(liquidation.longUsd)}</span>
                  <span className="down">숏 {cash(liquidation.shortUsd)}</span>
                </>
              ) : (
                <span>
                  {liveBar
                    ? "진행 중인 시간은 청산 집계 전입니다."
                    : "이 시간의 청산 기록이 없습니다."}
                </span>
              )}
            </div>
          ) : (
            <span className="lowerHint">
              거래량은 BTC 단위로 약 1분마다 갱신합니다.
            </span>
          )}
          <button
            className="pricePast"
            onClick={earlier}
            disabled={!bars.length || past === "loading" || past === "end"}
          >
            <History size={16} />
            {past === "loading"
              ? "불러오는 중"
              : past === "end"
                ? "조회 한도 도달"
                : past === "error"
                  ? "이전 시세 재시도"
                  : "이전 시세 불러오기"}
          </button>
        </div>
      </section>
      <div className="chartMeta">
        <span>
          {liq
            ? "청산액은 XOOMAR의 BTCUSDT 기준입니다. 위는 롱, 아래는 숏이며 제공 범위 밖은 비워 둡니다."
            : "휠이나 두 손가락으로 확대하고, 차트를 드래그해 과거로 이동하세요."}{" "}
          {step === 86400
            ? "일봉은 한국 시간 오전 9시에 시작합니다."
            : step === 14400
              ? "4시간봉은 UTC 기준으로 1시간봉 4개를 묶습니다."
              : ""}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ <ExternalLink size={13} />
        </a>
      </div>
      <div className="tvNotice">
        Copyright (с) 2025 TradingView, Inc.{" "}
        <a href="/charts-license.txt" target="_blank" rel="noreferrer">
          라이선스
        </a>
      </div>
    </div>
  );
}
