"use client";

import type { Book } from "../lib/ai";
import { color, num, signed } from "./PerpRecords";

const decisions = [
  "급변 종료",
  "단기 종료",
  "부분 익절",
  "수익 보호",
  "목표 확대",
  "전략 종료",
  "반전 종료",
];

function results({ prefs, deals }: Book) {
  let balance = prefs.seed,
    peak = balance,
    drop = 0,
    wins = 0;
  for (const trade of deals) {
    balance += trade.pnl;
    peak = Math.max(peak, balance);
    drop = Math.max(drop, ((peak - balance) / peak) * 100);
    if (trade.pnl > 0) wins++;
  }
  return {
    gain: ((balance - prefs.seed) / prefs.seed) * 100,
    count: deals.length,
    win: deals.length ? (100 * wins) / deals.length : null,
    drop,
  };
}

export function StrategyCompare({
  adaptive,
  previous,
  baseline,
  hourly,
}: {
  adaptive: Book;
  previous: Book;
  baseline: Book;
  hourly: Book;
}) {
  const ai = results(adaptive),
    fixed = results(baseline),
    oneHour = results(hourly),
    prior = results(previous);
  const difference = Number((ai.gain - prior.gain).toFixed(2)) || 0;
  const titles = adaptive.deals.flatMap(
    (d) => d.reviews?.map((r) => r.title) ?? [],
  );
  const rows = [
    ["수익률", ai.gain, fixed.gain, 2, 1],
    ["종료 거래", ai.count, fixed.count, 0, 0],
    ["승률", ai.win, fixed.win, 1, 1],
    ["최대 낙폭", ai.drop, fixed.drop, 2, -1],
  ] as const;

  return (
    <section className="strategyCompare" aria-label="최근 30일 종료 전략 비교">
      <div className="strategyHeading">
        <h3>종료 전략 비교 · 최근 30일</h3>
        <span>시작 자금 {num(adaptive.prefs.seed)} USDT</span>
      </div>
      <div className="strategyTable">
        <table aria-label="같은 기간과 시작 자금으로 비교한 모의 성과">
          <thead>
            <tr>
              <th scope="col">지표</th>
              <th scope="col">15분 점검</th>
              <th scope="col">고정 기준</th>
              <th scope="col">차이</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, a, b, digits, direction]) => {
              const change =
                a === null || b === null
                  ? null
                  : Number((a - b).toFixed(digits)) || 0;
              const value = (v: number | null) => {
                if (v === null) return "—";
                if (label === "수익률") return signed(v, digits) + "%";
                return num(v, digits) + (direction ? "%" : "건");
              };
              return (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{value(a)}</td>
                  <td>{value(b)}</td>
                  <td className={color((change ?? 0) * direction)}>
                    {change === null
                      ? "—"
                      : signed(change, digits) + (direction ? "%p" : "건")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        15분마다 보유를 점검한 결과와 처음 정한 목표를 유지한 시간봉 전략을
        비교합니다. 낙폭은 거래 종료 시점의 잔고로 계산합니다.
      </p>
      <dl aria-label="보유 중 AI 판단 횟수">
        {decisions.map((name) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{titles.filter((title) => title.includes(name)).length}회</dd>
          </div>
        ))}
      </dl>
      <div className="strategyIntervals">
        <h4>AI 조정 수익률 · 같은 30일</h4>
        <dl>
          <div>
            <dt>1시간봉만</dt>
            <dd>{signed(oneHour.gain)}%</dd>
          </div>
          <div>
            <dt>1시간 + 4시간</dt>
            <dd>{signed(prior.gain)}%</dd>
          </div>
          <div>
            <dt>15분 추가</dt>
            <dd>{signed(ai.gain)}%</dd>
          </div>
          <div>
            <dt>추가 전 대비</dt>
            <dd>
              <span className={color(difference)}>{signed(difference)}%p</span>
            </dd>
          </div>
        </dl>
        <p>
          15분 점검은 1시간·4시간 전략에 단기 판단을 추가하고 15분봉으로 체결
          순서를 확인합니다. 더 자주 점검해도 수익률은 낮아질 수 있습니다.
        </p>
      </div>
    </section>
  );
}
