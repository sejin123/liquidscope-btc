"use client";
import { useMemo, useRef, useEffect, useState } from "react";
import { ExternalLink, RotateCcw, X } from "lucide-react";
import { useSpikes, SpikeRail } from "./SpikeRail";
import { CandlePlot, type PlotNav } from "./CandlePlot";
import { kstTime, intervals, type Bar, type Interval } from "../lib/candles";
import type { Position } from "../lib/perp";
import { useMarket } from "./MarketData";
import { color, num, sideName } from "./PerpRecords";
import {
  TradeHeader,
  TradeStatus,
  useTradeLayer,
  type TradeSource,
} from "./TradeLayer";

export function PerpChart({
  bars,
  step,
  choose,
  levels: manual = null,
  hide,
  tick,
  market = false,
  source,
}: {
  bars: Bar[];
  step: Interval;
  choose: (s: Interval) => void;
  levels?: Position | null;
  hide?: () => void;
  tick?: import("../lib/derivatives").Tick | null;
  market?: boolean;
  source?: TradeSource;
}) {
  const { rate, cash, rows } = useMarket();
  const [cursor, inspect] = useState<number | null>(null);
  const [liquid, set] = useState(true);
  const nav = useRef<PlotNav | null>(null);
  const layer = useTradeLayer(bars, step, choose, nav, market, source);
  const levels = manual ?? layer.levels;
  const [fit, setFit] = useState(false);
  useEffect(() => {
    setFit(false);
  }, [levels?.side, layer.start, layer.replay]);
  const spikes = useSpikes(bars, step, cursor, nav);
  const latest = bars.at(-1)!;
  const bar =
    bars.find((b) => b.time === (cursor ?? spikes.selected?.bar)) ?? latest;
  const current =
    !!tick && Math.floor(tick.at / 1000 / step) * step === latest.time;
  const lines = useMemo(
    () => (levels && !liquid ? { ...levels, liquidation: null } : levels),
    [levels, liquid],
  );
  return (
    <div ref={layer.root} className="tradeShell">
      <section className="card terminal">
        <TradeHeader layer={layer} />
        <div className="priceTools">
          <div className="tfList">
            {intervals.map(([t, l]) => (
              <button
                key={t}
                aria-pressed={step === t}
                onClick={() => choose(t)}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="fButtons">
            {levels && (
              <div className="axisModes" role="group" aria-label="가격축 범위">
                <button
                  aria-pressed={!fit}
                  title="화면에 보이는 캔들 기준으로 가격축 유지"
                  onClick={() => setFit(false)}
                >
                  캔들 기준
                </button>
                <button
                  aria-pressed={fit}
                  title="표시 중인 가격선을 모두 포함하도록 가격축 조정"
                  onClick={() => setFit(true)}
                >
                  전체 가격선
                </button>
              </div>
            )}
            {levels?.liquidation && (
              <button className="fLink" onClick={() => set(!liquid)}>
                {liquid ? "청산선 숨기기" : "청산선 표시"}
              </button>
            )}
            <button
              aria-label="차트 초기화"
              onClick={() => {
                setFit(false);
                spikes.clear();
                layer.reset();
              }}
            >
              <RotateCcw size={16} />
            </button>
          </div>
        </div>
        <TradeStatus layer={layer} tick={tick} />
        {levels && (
          <div className="guideBar">
            <b>
              {sideName(levels.side)} {levels.leverage}×
            </b>
            <span>진입 {cash(levels.entry, 2)}</span>
            <span className="up">익절 {cash(levels.profit, 2)}</span>
            <span className="down">손절 {cash(levels.stop, 2)}</span>
            {liquid && levels.liquidation && (
              <span>청산 {cash(levels.liquidation, 2)}</span>
            )}
            <button
              onClick={manual ? hide : () => layer.draw(false)}
              aria-label="가격선 숨기기"
            >
              <X size={16} />
            </button>
          </div>
        )}
        {!source && <SpikeRail layer={spikes} choose={choose} />}
        <div className="candleHUD">
          <div className="barRead">
            <strong>
              {kstTime(bar.time).slice(5, 16)} KST
              <em>
                {bar !== latest ? "과거 봉" : current ? "진행 중" : "최근 봉"}
              </em>
            </strong>
            <div className={color(bar.close - bar.open)}>
              {(["open", "high", "low", "close"] as const).map((k, i) => (
                <span key={k}>
                  <small>{["시", "고", "저", "종"][i]}</small>
                  {cash(bar[k], 2)}
                </span>
              ))}
            </div>
          </div>
          <div className="avgRead">
            <span>
              {current ? "현재가" : "최근 종가"} <b>{cash(latest.close, 2)}</b>
              {current && " · " + kstTime(tick.at / 1000).slice(11) + " KST"}
            </span>
            <span className="fastMA">MA 20</span>
            <span className="slowMA">MA 60</span>
            <span>
              거래량 {bar.volume === null ? "—" : num(bar.volume, 3) + " BTC"}
            </span>
            <span className="priceUnit">
              Bybit · {rate ? "KRW 환산" : "USDT"}
            </span>
          </div>
        </div>
        <div className="canvasWrap">
          <CandlePlot
            fitLevels={fit}
            tradeChart={!!source}
            spikes={source ? undefined : spikes}
            trades={layer.tradeMarks}
            locate={layer.move}
            bars={bars}
            rate={rate}
            rows={rows}
            step={step}
            liquidations={false}
            ma20
            ma60
            levels={lines}
            line={false}
            focus={null}
            nav={nav}
            onCursor={inspect}
          />
        </div>
      </section>
      <div className="chartMeta">
        <span>
          체결가 약 2초 · 봉과 거래량 약 20초 간격 갱신 · 청산은 표시가격 기준
          {layer.visible
            ? " · 부분 익절과 시가 종료는 해당 봉에, 마감 판정은 직전 봉에 표시"
            : ""}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ <ExternalLink size={13} />
        </a>
      </div>
      <div className="tvNotice">
        Copyright (с) 2025 TradingView, Inc.{" "}
        <a href="/charts-license.txt">라이선스</a>
      </div>
    </div>
  );
}
