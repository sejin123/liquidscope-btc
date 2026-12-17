"use client";
import { useState, useId } from "react";
import {
  ChartNoAxesColumn,
  ChartSpline,
  ChevronDown,
  Activity,
  TriangleAlert,
} from "lucide-react";
import { HOUR, kst, type Snapshot } from "../lib/market";
import { surgeAt, compact } from "../lib/analysis";
import { time, num } from "./Charts";
import { useMarket, Threshold } from "./MarketData";

function stepSize(n: number) {
  const base = 10 ** Math.floor(Math.log10(Math.max(n, 0.000001)));
  return (
    ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((t) => t * base >= n) ||
      10) * base
  );
}
export function Surge({ s, stale }: { s: Snapshot; stale: boolean }) {
  const { rows, threshold, cash } = useMarket();
  const t = Date.parse(s.sourceAt),
    result = surgeAt(rows, t, threshold);
  const hit = !stale && result?.hit;
  const range = kst(t).slice(11, 16) + "–" + kst(t + HOUR).slice(11, 16);
  return (
    <section role="status" className={"card surge " + (hit ? "alarm" : "")}>
      <div className="surgeLabel">
        {hit ? <TriangleAlert size={19} /> : <Activity size={20} />}
        <b>
          {stale ? "마지막 집계" : hit ? "청산 급증 감지" : "청산 급증 모니터"}
        </b>
      </div>
      <div className="surgeBody">
        <span>
          {time(s.sourceAt).slice(0, 5)} {range} KST
        </span>
        <strong>{cash(s.evidence.data.at(-1)!.totalUsd)}</strong>
        <i />
        {result ? (
          <span>
            직전 24시간 평균 대비 <b>{num(result.ratio, 2)}배</b>
          </span>
        ) : (
          <span>비교할 시간별 기록 부족</span>
        )}
      </div>
      <Threshold />
    </section>
  );
}

function segments(
  values: (number | null)[],
  x: (i: number) => number,
  y: (v: number) => number,
) {
  const paths: string[] = [];
  let p = "";
  values.forEach((v, i) => {
    if (v === null) {
      if (p) paths.push(p);
      p = "";
      return;
    }
    p += (p ? " L" : "M") + x(i) * 10 + "," + y(v) * 2;
  });
  if (p) paths.push(p);
  return paths;
}
const periods = [1, 4, 12, 24, 48, 168];
const duration = (p: number) => (p === 168 ? "7일" : p + "시간");

export function Chart({ s }: { s: Snapshot }) {
  const { rows, price, unit, cash, rate, threshold } = useMarket();
  const [period, setPeriod] = useState(24),
    [focus, setFocus] = useState<number | null>(null);
  const [bars, setBars] = useState(true),
    [showL, setShowL] = useState(true),
    [showS, setShowS] = useState(true),
    [showPrice, setShowPrice] = useState(true);
  const clipId = "clip" + useId().replaceAll(":", "");
  const end = Date.parse(s.sourceAt);
  const slots = Array.from(
    { length: period },
    (_, i) => end - (period - 1 - i) * HOUR,
  );
  const data = slots.map((t) => rows.get(t)),
    missing = data.filter((v) => !v).length;
  const large = slots.map((t) => {
    const v = surgeAt(rows, t, threshold);
    return v?.hit ? v : null;
  });
  const currentBars = bars || missing > 0 || period === 1;
  let ls = 0,
    ss = 0;
  const values = data.map((h) => {
    if (!h) return null;
    ls += h.longUsd;
    ss += h.shortUsd;
    return [
      showL ? (currentBars ? h.longUsd : ls) : 0,
      showS ? (currentBars ? h.shortUsd : ss) : 0,
    ];
  });
  const a = Math.max(0, ...values.map((v) => v?.[0] ?? 0)),
    b = Math.max(0, ...values.map((v) => v?.[1] ?? 0));
  const step = stepSize((currentBars ? a + b : Math.max(a, b)) / 5 || 1);
  const top = currentBars
    ? Math.max(showL ? 1 : 0, Math.ceil(a / step))
    : Math.max(1, Math.ceil(Math.max(a, b) / step));
  const bottom = currentBars && showS ? Math.max(1, Math.ceil(b / step)) : 0;
  const nt = top + bottom,
    y = (v: number) => (100 * (top - v / step)) / nt;
  const x = (i: number) => ((i + 0.5) * 100) / period;
  const prices = slots.map((t) => price.data?.byHour[t] ?? null);
  const available = prices.filter((v): v is number => v !== null);
  const visible = showPrice && available.length > 0;
  const min = available.length ? Math.min(...available) : 0,
    max = available.length ? Math.max(...available) : 0;
  const pad = Math.max((max - min) * 0.12, max * 0.0004, 1);
  const py = (v: number) => (100 * (max + pad - v)) / (max - min + 2 * pad);
  const lastPrice = prices.at(-1);
  const f = focus !== null && focus < period ? focus : null;
  const labelAt = (t: number) =>
    period === 168
      ? kst(t).slice(5, 10).replace("-", "/")
      : kst(t).slice(11, 16);
  function changePeriod(p: number) {
    setPeriod(p);
    setFocus(null);
  }
  function axis(v: number) {
    const c = v * (rate || 1);
    if (rate) return Math.round(c / 1e4).toLocaleString("ko-KR") + "만";
    return "$" + Math.round(v).toLocaleString("en-US");
  }
  function volumeTick(v: number) {
    if (!rate || !v) return compact(v, rate);
    const krw = v * rate;
    if (krw >= 1e12) return +(krw / 1e12).toFixed(2) + "조";
    if (krw >= 1e8)
      return +(krw / 1e8).toFixed(krw >= 1e10 ? 0 : krw >= 1e9 ? 1 : 2) + "억";
    if (krw >= 1e4) return +(krw / 1e4).toFixed(krw >= 1e6 ? 0 : 1) + "만";
    return "₩" + Math.round(krw);
  }
  const firstMidnight = (24 - Number(kst(slots[0]).slice(11, 13))) % 24;
  const tick = (i: number, major: boolean) =>
    period === 168
      ? (i - firstMidnight) % (major ? 48 : 24) === 0
      : i % Math.max(1, Math.floor(period / (major ? 3 : 6))) === 0;
  return (
    <article className="card plot marketPlot">
      <div className="plotTitle">
        <h2>청산액과 BTC 가격</h2>
        <div className="seg duration">
          {periods.map((p) => (
            <button
              key={p}
              aria-pressed={period === p}
              onClick={() => changePeriod(p)}
            >
              {duration(p)}
            </button>
          ))}
        </div>
        <label className="threshold mobilePeriod">
          <select
            aria-label="차트 기간"
            value={period}
            onChange={(e) => changePeriod(+e.target.value)}
          >
            {periods.map((p) => (
              <option key={p} value={p}>
                {duration(p)}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      <div className="plotTools">
        <div className="legend">
          <button
            className="green"
            aria-pressed={showL}
            onClick={() => {
              if (!showS && showL) setShowS(true);
              setShowL(!showL);
            }}
          >
            <i className="square" />롱 청산
          </button>
          <button
            className="red"
            aria-pressed={showS}
            onClick={() => {
              if (!showL && showS) setShowL(true);
              setShowS(!showS);
            }}
          >
            <i className="square" />숏 청산
          </button>
          <button
            className="btcToggle"
            aria-pressed={showPrice}
            onClick={() => setShowPrice(!showPrice)}
          >
            <i />
            BTC 가격
          </button>
          <span className="axisHint">{unit}</span>
        </div>
        <div className="view">
          <button
            aria-label="시간별 막대그래프"
            title="시간별 막대그래프"
            aria-pressed={currentBars}
            onClick={() => setBars(true)}
          >
            <ChartNoAxesColumn size={17} />
          </button>
          <button
            title={
              missing
                ? "빈 시간대가 있어 누적할 수 없습니다"
                : "누적 청산액 보기"
            }
            aria-label="누적 청산액 보기"
            disabled={!!missing || period === 1}
            aria-pressed={!currentBars}
            onClick={() => setBars(false)}
          >
            <ChartSpline size={17} />
          </button>
        </div>
      </div>
      <div
        className={"graph " + (visible ? "withPrice" : "")}
        onPointerLeave={() => setFocus(null)}
      >
        {Array.from({ length: nt + 1 }, (_, i) => (
          <div
            key={i}
            className={"gridLine " + (i === top ? "zero" : "")}
            style={{ top: (i / nt) * 100 + "%" }}
          >
            <span>{volumeTick(Math.abs((top - i) * step))}</span>
          </div>
        ))}
        {visible &&
          [0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="priceTick" style={{ top: i * 25 + "%" }}>
              {axis(max + pad - (i * (max - min + 2 * pad)) / 4)}
            </span>
          ))}
        {currentBars ? (
          <div className={"columns " + (period > 48 ? "dense" : "")}>
            {values.map((v, i) => (
              <div className={"column " + (!v ? "blankSlot" : "")} key={i}>
                {v && v[0] > 0 && (
                  <i
                    className="long"
                    style={{
                      bottom: 100 - y(0) + "%",
                      height: y(0) - y(v[0]) + "%",
                    }}
                  />
                )}
                {v && v[1] > 0 && (
                  <i
                    className="short"
                    style={{ top: y(0) + "%", height: y(-v[1]) - y(0) + "%" }}
                  />
                )}
              </div>
            ))}
          </div>
        ) : (
          <svg
            className="cumLine"
            viewBox="0 0 1000 200"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[0, 1].map(
              (j) =>
                (j ? showS : showL) && (
                  <path
                    key={j}
                    d={segments(
                      values.map((v) => v?.[j] ?? null),
                      x,
                      y,
                    ).join(" ")}
                    stroke={j ? "var(--red)" : "var(--green)"}
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                ),
            )}
          </svg>
        )}
        {visible && (
          <>
            <svg
              className="cumLine btcLine"
              viewBox="0 0 1000 200"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <clipPath id={clipId}>
                  <rect width="1000" height="200" />
                </clipPath>
              </defs>
              <g clipPath={"url(#" + clipId + ")"}>
                {segments(prices, x, py).map((d, i) => (
                  <g key={i}>
                    {[true, false].map((back) => (
                      <path
                        key={String(back)}
                        d={d}
                        stroke={back ? "var(--panel)" : "var(--btc)"}
                        opacity={back ? 0.75 : 1}
                        strokeWidth={back ? 4.8 : 2.3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        fill="none"
                      />
                    ))}
                  </g>
                ))}
              </g>
            </svg>
            {prices.map(
              (p, i) =>
                p !== null &&
                (i === period - 1 ||
                  f === i ||
                  (!prices[i - 1] && !prices[i + 1])) && (
                  <i
                    className="priceDot"
                    key={i}
                    style={{ left: x(i) + "%", top: py(p) + "%" }}
                  />
                ),
            )}
          </>
        )}
        <div className="hit">
          {slots.map((t, i) => (
            <button
              key={t}
              className={f === i ? "chosen" : ""}
              onPointerEnter={() => setFocus(i)}
              onFocus={() => setFocus(i)}
              onBlur={() => setFocus(null)}
              onClick={() => setFocus(i)}
              aria-label={
                time(new Date(t).toISOString()) +
                (data[i] ? " 청산 " + cash(data[i]!.totalUsd, 2) : " 미집계") +
                (prices[i] !== null ? " BTC " + cash(prices[i]!, 2) : "") +
                (large[i]
                  ? " 대규모 청산 " + large[i]!.ratio.toFixed(1) + "배"
                  : "")
              }
            >
              {large[i] && <i className="bigSpike" aria-hidden="true" />}
              {tick(i, false) && (
                <span className={tick(i, true) ? "major" : "minor"}>
                  {labelAt(t)}
                </span>
              )}
            </button>
          ))}
        </div>
        {f !== null && (
          <div
            className={"tip " + (x(f) > 50 ? "left" : "")}
            role="tooltip"
            style={{ left: x(f) + "%" }}
          >
            <b>
              {time(new Date(slots[f]).toISOString())} KST{" "}
              {currentBars ? "" : "· 누적"}
            </b>
            {large[f] && (
              <div className="gold">
                대규모 청산{" "}
                <strong>
                  {large[f]!.ratio.toFixed(1)}배 ·{" "}
                  {cash(large[f]!.item.totalUsd)}
                </strong>
              </div>
            )}
            {values[f] ? (
              <>
                {showL && (
                  <div>
                    <span className="up">롱</span>
                    {cash(values[f]![0], 2)}
                  </div>
                )}
                {showS && (
                  <div>
                    <span className="down">숏</span>
                    {cash(values[f]![1], 2)}
                  </div>
                )}
                {currentBars && (
                  <div>
                    청산 건수 <strong>{num(data[f]!.count)}건</strong>
                  </div>
                )}
              </>
            ) : (
              <div>청산 미집계</div>
            )}
            {showPrice && (
              <div>
                <span className="gold">BTC 종가</span>
                {prices[f] !== null ? cash(prices[f]!, 2) : "누락"}
              </div>
            )}
          </div>
        )}
      </div>
      {large.some(Boolean) && (
        <div className="bigKey">
          <i />
          대규모 청산 {large.filter(Boolean).length}건 · 직전 24시간 평균의{" "}
          {threshold}배 이상
        </div>
      )}
      <div className="period graphFoot">
        <span className="gold">
          {showPrice
            ? lastPrice
              ? "BTC 종가 " + cash(lastPrice, 2)
              : price.busy
                ? "가격 조회 중"
                : "종가 미제공"
            : currentBars
              ? "시간별 청산액"
              : "누적 청산액"}
        </span>
        <span>
          {time(new Date(slots[0]).toISOString())} –{" "}
          {time(new Date(end + HOUR).toISOString())} KST
        </span>
      </div>
      {(missing > 0 ||
        (showPrice &&
          ((!price.busy && available.length < period) || price.error))) && (
        <p className="plotNote">
          {missing > 0 ? "청산 미집계 " + missing + "시간 · " : ""}
          {showPrice && price.error ? "BTC 가격 갱신 실패 · " : ""}누락된 구간은
          비워 둡니다.
        </p>
      )}
    </article>
  );
}
