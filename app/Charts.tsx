"use client";
import { useId } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { useMarket } from "./MarketData";
import { HOUR, kst, SCALE, sum, type Snapshot } from "../lib/market";

export const num = (n: number, d = 0) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
export const usd = (u: number, d = 0) => "$" + num(u / SCALE, d);
export const time = (s: string, full = false) =>
  kst(s)
    .slice(full ? 0 : 5, full ? 19 : 16)
    .replace("T", " ")
    .replaceAll("-", ".");
const pct = (part: number, all: number) =>
  all ? num((part / all) * 100, 1) + "%" : "—";
function Spark({ values }: { values: number[] }) {
  const id = useId().replace(/:/g, "");
  const max = Math.max(...values, 1);
  const coords = values.map((v, i) => [
    (i * 126) / (values.length - 1),
    46 - (v / max) * 41,
  ]);
  const path = coords
    .map(([x, y], i) => {
      if (!i) return "M" + x + "," + y;
      const [a, b] = coords[i - 1],
        m = (x + a) / 2;
      return "C" + m + "," + b + " " + m + "," + y + " " + x + "," + y;
    })
    .join(" ");
  return (
    <svg
      className="spark"
      viewBox="0 0 126 52"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".32" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      <path d={path + " L126,52 L0,52 Z"} fill={"url(#" + id + ")"} />
      <path
        d={path}
        stroke="currentColor"
        strokeWidth="1.9"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

export function Metrics({ s }: { s: Snapshot }) {
  const { cash, short, won } = useMarket();
  const all = s.evidence.data,
    rows = all.slice(-24),
    prior = all.slice(-48, -24);
  const compare =
    prior.length === 24 &&
    Date.parse(rows[0].hour) - Date.parse(prior[0].hour) === HOUR * 24 &&
    prior.every(
      (h, i) =>
        !i || Date.parse(h.hour) - Date.parse(prior[i - 1].hour) === HOUR,
    );
  return (
    <section className="kpis" aria-label="최근 집계 24시간 요약">
      {(
        [
          ["totalUsd", "총 청산액", "purple", s.total],
          ["longUsd", "롱 청산액", "green", s.long],
          ["shortUsd", "숏 청산액", "red", s.short],
        ] as const
      ).map(([key, title, color, amount]) => {
        const base = compare ? sum(prior, key) : 0;
        const delta = base ? (100 * (amount - base)) / base : null;
        return (
          <article className={"card metric " + color} key={key}>
            <div className="metricTitle">
              <i className="square" />
              {title}
              <span className="smallTag">24h</span>
            </div>
            <div className="money" title={cash(amount / SCALE, 4)}>
              {won ? short(amount / SCALE) : usd(amount)}
            </div>
            <div className="subKpi">
              {delta === null ? (
                <span>비교 구간 없음</span>
              ) : (
                <>
                  <b className={delta > 0 ? "up" : delta < 0 ? "down" : ""}>
                    {delta > 0 ? (
                      <TrendingUp size={15} />
                    ) : delta < 0 ? (
                      <TrendingDown size={15} />
                    ) : null}
                    {delta > 0 ? "+" : ""}
                    {num(delta, 1)}%
                  </b>
                  <span>직전 24시간 대비</span>
                </>
              )}
            </div>
            <Spark values={rows.map((h) => h[key])} />
          </article>
        );
      })}
    </section>
  );
}

export function Ratio({ s }: { s: Snapshot }) {
  const ratio = s.total ? s.long / s.total : 0;
  const angle = Math.max(0, Math.min(100, ratio * 100));
  const gap = ratio > 0 && ratio < 1 ? 0.95 : 0;
  return (
    <article className="card ratio">
      <h2>
        롱·숏 청산 비중 <span className="smallTag">24h</span>
      </h2>
      <div className="ring">
        <svg
          viewBox="0 0 220 220"
          role="img"
          aria-label={
            "롱 " + pct(s.long, s.total) + ", 숏 " + pct(s.short, s.total)
          }
        >
          <circle
            cx="110"
            cy="110"
            r="95"
            fill="none"
            stroke="var(--line)"
            strokeWidth="22"
          />
          {s.total > 0 && (
            <g transform="rotate(-90 110 110)" fill="none" strokeWidth="22">
              <circle
                cx="110"
                cy="110"
                r="95"
                pathLength="100"
                stroke="var(--green)"
                strokeDasharray={Math.max(0, angle - gap) + " 100"}
                strokeDashoffset={-gap / 2}
              />
              <circle
                cx="110"
                cy="110"
                r="95"
                pathLength="100"
                stroke="var(--red)"
                strokeDasharray={Math.max(0, 100 - angle - gap) + " 100"}
                strokeDashoffset={-angle - gap / 2}
              />
            </g>
          )}
        </svg>
        <div>
          <span>총 청산 건수</span>
          <strong>
            {num(s.count)}
            <small>건</small>
          </strong>
        </div>
      </div>
      <div className="ratioLegend">
        {(
          [
            ["롱", "green", s.long],
            ["숏", "red", s.short],
          ] as const
        ).map(([title, color, u]) => (
          <div className={color} key={title}>
            <span>
              <i className="square" />
              {title}
            </span>
            <b>{pct(u, s.total)}</b>
          </div>
        ))}
      </div>
    </article>
  );
}
