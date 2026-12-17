"use client";
import { useState } from "react";
import { Flame, ChevronRight, Info, ChartCandlestick } from "lucide-react";
import { HOUR, dayOf, kst, type Snapshot } from "../lib/market";
import { heatLevel, surgeAt } from "../lib/analysis";
import { useMarket, Threshold } from "./MarketData";
import { time, num } from "./Charts";

type Side = "totalUsd" | "longUsd" | "shortUsd";
const modes = [
  ["totalUsd", "전체"],
  ["longUsd", "롱"],
  ["shortUsd", "숏"],
] as const;
const breaks = [0, 10000, 100000, 500000, 1000000, 5000000, 10000000];
function stamp(ms: number) {
  return time(new Date(ms).toISOString());
}
const slotLabel = (t: number) => stamp(t) + "–" + kst(t + HOUR).slice(11, 16);

export function Heatmap({ s, full = false }: { s: Snapshot; full?: boolean }) {
  const [side, setSide] = useState<Side>("totalUsd");
  const [picked, setPicked] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const { rows, price, week, threshold, short, cash } = useMarket();
  const end = Date.parse(s.sourceAt);
  const midnight = Date.parse(dayOf(end) + "T00:00:00+09:00");
  const start = midnight - 6 * 24 * HOUR;
  const days = Array.from({ length: 7 }, (_, i) => start + 24 * i * HOUR);
  const slots = Array.from({ length: 168 }, (_, i) => start + i * HOUR);
  const valid = slots.filter((t) => rows.has(t));
  const peak = valid.reduce(
    (p, t) => (rows.get(t)![side] > rows.get(p)![side] ? t : p),
    valid[0] ?? end,
  );
  const selected =
    hover ??
    (picked !== null && picked >= start && picked < start + 168 * HOUR
      ? picked
      : peak);
  const detail = rows.get(selected);
  const recent = Array.from({ length: 24 }, (_, i) => end - HOUR * i).map((t) =>
    surgeAt(rows, t, threshold),
  );
  const alerts = recent.filter((a): a is NonNullable<typeof a> => !!a?.hit);
  const high = rows.get(peak)?.[side] || 0;
  function cellText(t: number) {
    const h = rows.get(t);
    return (
      slotLabel(t) +
      " " +
      (h ? cash(h[side], 2) : t > end ? "집계 전" : "미집계")
    );
  }
  return (
    <>
      <section className="card heatmap">
        <div className="heatHead">
          <div className="heatName">
            <h2>{full ? "시간대별 청산 강도" : "청산 히트맵"}</h2>
            <span className="smallTag">최근 7일</span>
          </div>
          <div className="heatTools">
            <div className="seg" role="group" aria-label="히트맵 포지션">
              {modes.map(([key, label]) => (
                <button
                  key={key}
                  aria-pressed={side === key}
                  onClick={() => {
                    setSide(key);
                    setPicked(null);
                    setHover(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {!full && (
              <a className="mutedLink" href="#heatmap">
                상세 보기 <ChevronRight size={15} />
              </a>
            )}
          </div>
        </div>
        <div className="heatKey">
          <span>
            최대 <b>{stamp(peak)} KST</b> <strong>{cash(high)}</strong>
          </span>
          <div className="scale">
            <span>낮음</span>
            {Array.from({ length: 8 }, (_, i) => (
              <i className={"heatCell l" + i} key={i} />
            ))}
            <span>높음</span>
            <i className="heatCell unavailable" />
            <span>미집계</span>
          </div>
        </div>
        <div className="heatScroll" onPointerLeave={() => setHover(null)}>
          <div className="heatGrid">
            <div className="heatLine heatTicks">
              <span>KST</span>
              {Array.from({ length: 24 }, (_, i) => (
                <span key={i}>{String(i).padStart(2, "0")}</span>
              ))}
            </div>
            {days.map((day, i) => (
              <div className="heatLine" key={day}>
                <span>{dayOf(day).slice(5).replace("-", ".")}</span>
                {slots.slice(24 * i, 24 * i + 24).map((t) => {
                  const h = rows.get(t);
                  return (
                    <button
                      key={t}
                      className={
                        "heatCell " +
                        (h
                          ? "l" + heatLevel(h[side])
                          : t > end
                            ? "future"
                            : "unavailable") +
                        (selected === t ? " active" : "") +
                        (t === peak ? " peak" : "")
                      }
                      aria-label={cellText(t)}
                      title={cellText(t)}
                      aria-pressed={selected === t}
                      onMouseEnter={() => setHover(t)}
                      onFocus={() => setHover(t)}
                      onBlur={() => setHover(null)}
                      onClick={() => {
                        setPicked(t);
                        setHover(null);
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="heatInfo" aria-live="polite">
          <div>
            <span>선택 시간 · KST</span>
            <b>{slotLabel(selected)}</b>
          </div>
          {detail ? (
            <>
              <div>
                <span>총 청산액</span>
                <b>{cash(detail.totalUsd, 2)}</b>
              </div>
              <div>
                <span>롱 청산</span>
                <b className="up">{cash(detail.longUsd, 2)}</b>
              </div>
              <div>
                <span>숏 청산</span>
                <b className="down">{cash(detail.shortUsd, 2)}</b>
              </div>
              <div>
                <span>청산 건수</span>
                <b>{num(detail.count)}건</b>
              </div>
              <div>
                <span>BTC 종가</span>
                <a
                  className="hourLink"
                  href={"#price?hour=" + selected / 1000}
                  title="선택한 시간의 BTC 차트 열기"
                >
                  <b className="gold">
                    {price.data?.byHour[selected]
                      ? cash(price.data.byHour[selected], 2)
                      : "차트 보기"}
                  </b>
                  <ChartCandlestick size={17} />
                </a>
              </div>
            </>
          ) : (
            <div>
              <span>
                {selected > end
                  ? "아직 집계되지 않은 시간입니다."
                  : "해당 시간의 청산 기록이 없습니다."}
              </span>
            </div>
          )}
        </div>
        {week.error && (
          <p className="plotNote">
            7일 청산 내역을 갱신하지 못해 확인 가능한 구간만 표시합니다.
          </p>
        )}
        {full && (
          <div className="legendBox">
            <h3>셀 색상 기준</h3>
            <div className="breaks">
              {Array.from({ length: 8 }, (_, i) => (
                <span key={i}>
                  <i className={"heatCell l" + i} />
                  {i === 0
                    ? cash(0)
                    : i === 1
                      ? short(10000) + " 미만"
                      : short(breaks[i - 1]) + " 이상"}
                </span>
              ))}
            </div>
            <p>
              한국 날짜 기준 7일간 실제로 청산된 금액입니다. 빈칸은 집계 전,
              빗금은 데이터가 없는 시간입니다. 셀을 선택하면 해당 시간의 상세
              금액이 표시됩니다.
            </p>
          </div>
        )}
      </section>
      {full && (
        <section className="card alertHistory">
          <div className="tableTitle">
            <h2>
              <Flame size={19} className="gold" />
              최근 24시간 급증 기록{" "}
              <span className="badge">{alerts.length}건</span>
            </h2>
            <Threshold />
          </div>
          {alerts.length ? (
            <div className="tableScroll">
              <table>
                <thead>
                  <tr>
                    <th>시간대 (KST)</th>
                    <th>청산액</th>
                    <th>직전 24시간 평균</th>
                    <th>평균 대비</th>
                    <th>비중이 더 큰 포지션</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((a) => (
                    <tr key={a.item.hour}>
                      <td>
                        <button
                          className="timeBtn"
                          onClick={() => {
                            setPicked(Date.parse(a.item.hour));
                            document
                              .querySelector(".heatmap")
                              ?.scrollIntoView({ block: "start" });
                          }}
                        >
                          {slotLabel(Date.parse(a.item.hour))}
                        </button>
                      </td>
                      <td>{cash(a.item.totalUsd, 2)}</td>
                      <td>{cash(a.avg, 2)}</td>
                      <td className="gold">{num(a.ratio, 2)}배</td>
                      <td>
                        {a.item.longUsd === a.item.shortUsd
                          ? "동일"
                          : a.item.longUsd > a.item.shortUsd
                            ? "롱"
                            : "숏"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">
              {recent.every((v) => !v)
                ? "비교할 구간이 부족합니다."
                : "비교 가능한 구간에 " +
                  threshold +
                  "배 이상 급증한 시간이 없습니다."}
            </p>
          )}
          <div className="tableFoot">
            <Info size={16} />각 시간의 총 청산액을 해당 시간 직전 24시간의
            시간당 평균과 비교합니다. {recent.filter(Boolean).length}개 구간을
            계산했습니다.
          </div>
        </section>
      )}
    </>
  );
}
