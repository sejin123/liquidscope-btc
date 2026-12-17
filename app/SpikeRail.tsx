"use client";
import { useState, useMemo, useEffect, type RefObject } from "react";
import { Activity, ChevronDown, LocateFixed, X } from "lucide-react";
import { chartSpikes, type Spike } from "../lib/analysis";
import { kstTime, type Bar, type Interval } from "../lib/candles";
import { useMarket, Threshold } from "./MarketData";
import type { PlotNav } from "./CandlePlot";

const storage = "ls-btc-show-spikes";
export const dominance = (s: Spike["side"]) =>
  s === "long" ? "롱" : s === "short" ? "숏" : "동률";
const hourRange = (at: number) =>
  kstTime(at).slice(5, 16) + "–" + kstTime(at + 3600).slice(11, 16);
export function useSpikes(
  bars: Bar[],
  step: Interval,
  cursor: number | null,
  nav: RefObject<PlotNav | null>,
  focus: number | null = null,
) {
  const { rows, threshold, week } = useMarket();
  const [enabled, display] = useState(true);
  const [chosen, pin] = useState<number | null>(null);
  useEffect(() => {
    try {
      display(localStorage.getItem(storage) !== "off");
    } catch {}
  }, []);
  const data = useMemo(
    () => chartSpikes(rows, threshold, step, bars, Date.now()),
    [rows, threshold, step, bars],
  );
  const { events, byBar } = data;
  useEffect(() => {
    if (chosen !== null && !events.some((e) => e.at === chosen)) pin(null);
  }, [events, chosen]);
  const selected = enabled ? events.find((e) => e.at === chosen) : undefined;
  const hovered = cursor === null ? undefined : byBar.get(cursor);
  const focused = focus === null ? undefined : byBar.get(focus);
  const current = selected ?? hovered ?? focused ?? events.at(-1);
  const markers = useMemo(() => {
    if (!enabled) return [];
    const matched = new Map(byBar);
    if (selected) matched.set(selected.bar, selected);
    return [...matched.values()];
  }, [byBar, selected, enabled]);
  function toggle() {
    display(!enabled);
    pin(null);
    try {
      localStorage.setItem(storage, enabled ? "off" : "on");
    } catch {}
  }
  function jump(at: number) {
    const event = events.find((x) => x.at === at);
    if (event) {
      pin(at);
      nav.current?.seek(event.bar);
    }
  }
  function click(t: number | null) {
    if (!enabled) return;
    const event = t === null ? undefined : byBar.get(t);
    pin(!event || selected?.bar === t ? null : event.at);
  }
  const latest = Math.max(...rows.keys());
  return {
    enabled,
    toggle,
    current,
    events,
    selected,
    hovered,
    focused,
    markers,
    click,
    jump,
    clear: () => pin(null),
    comparable: data.comparable,
    step,
    threshold,
    delayed: !!week.error || Date.now() - latest > 3 * 3600000,
    latest,
  };
}
export type SpikeState = ReturnType<typeof useSpikes>;

export function SpikeRail({
  layer,
  choose,
}: {
  layer: SpikeState;
  choose: (s: Interval) => void;
}) {
  const {
    enabled,
    toggle,
    current: v,
    events,
    selected,
    hovered,
    step,
    clear,
    comparable,
    delayed,
    latest,
  } = layer;
  const { cash } = useMarket();
  return (
    <div className={"spikeRail" + (enabled ? " enabled" : "")}>
      <div className="spikeTools">
        <button
          className="spikeToggle"
          aria-pressed={enabled}
          onClick={toggle}
          aria-label="대규모 청산 표시"
          title="불러온 구간 전체의 급증 시간 수 · 표시 켜기/끄기"
        >
          <Activity size={16} />
          대규모 청산 <b>{enabled ? events.length + "건" : "꺼짐"}</b>
        </button>
        {enabled && (
          <>
            <Threshold label="차트 청산 급증 기준" />
            <div className="spikeLegend">
              <span>
                <i />롱 청산 우세
              </span>
              <span>
                <i />숏 청산 우세
              </span>
            </div>
          </>
        )}
        <span className="spikeOrigin">
          XOOMAR · 시간별
          {Number.isFinite(latest)
            ? " · " + kstTime(latest / 1000 + 3600).slice(5, 16) + " KST까지"
            : ""}
          {delayed && Number.isFinite(latest) ? " (지연)" : ""}
        </span>
      </div>
      {enabled && (
        <>
          {v ? (
            <div className="spikeDetail">
              <div className="spikeNav">
                <span>
                  {selected
                    ? "선택"
                    : hovered || layer.focused
                      ? "해당 봉"
                      : "최근"}
                </span>
                <label>
                  <select
                    aria-label="대규모 청산 시간 선택"
                    value={v.at}
                    onChange={(e) => layer.jump(+e.target.value)}
                  >
                    {[...events].reverse().map((e) => (
                      <option key={e.at} value={e.at}>
                        {hourRange(e.at)} · {dominance(e.side)}{" "}
                        {e.ratio.toFixed(1)}배
                      </option>
                    ))}
                  </select>
                  <span>{hourRange(v.at)}</span>
                  <ChevronDown size={14} />
                </label>
                <button
                  onClick={() => layer.jump(v.at)}
                  title="이 시간으로 이동"
                  aria-label="선택한 청산 봉으로 이동"
                >
                  <LocateFixed size={17} />
                </button>
                {selected && (
                  <button
                    onClick={clear}
                    title="선택 해제"
                    aria-label="청산 선택 해제"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              <div className="spikeTotals">
                <strong>{v.ratio.toFixed(1)}배</strong>
                <b>합계 {cash(v.item.totalUsd)}</b>
                <span className="up">롱 {cash(v.item.longUsd)}</span>
                <span className="down">숏 {cash(v.item.shortUsd)}</span>
              </div>
            </div>
          ) : (
            <div className="noSpikes">
              {!Number.isFinite(latest)
                ? "시간별 청산 기록이 아직 없습니다."
                : !comparable
                  ? "지금 불러온 봉에는 직전 24시간과 비교 가능한 집계가 없습니다."
                  : "불러온 구간에 기준 이상인 청산이 없습니다."}{" "}
              {step < 3600 && (
                <button onClick={() => choose(3600)}>1시간봉 보기</button>
              )}
            </div>
          )}
          <div className="spikeRule">
            직전 24시간 평균 대비 · OKX, Gate.io, HTX 합산
            {step < 3600
              ? " · 시간별 합계를 마지막 분봉에 표시"
              : step > 3600
                ? " · 봉마다 가장 큰 배수 표시"
                : ""}{" "}
            · KST
          </div>
        </>
      )}
    </div>
  );
}
