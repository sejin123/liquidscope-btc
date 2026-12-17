"use client";
import { useMemo, useState, useEffect } from "react";
import {
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Info,
  ChartCandlestick,
  TriangleAlert,
  SlidersHorizontal,
} from "lucide-react";
import {
  defaults,
  measure,
  parseTerms,
  scenario,
  type Input,
  type Side,
  type Levels,
  type RangeInfo,
  type Terms,
} from "../lib/scenarios";
import {
  intervals,
  kstTime,
  type Interval,
  type Quote,
  type Bar,
} from "../lib/candles";
import { useMarket } from "./MarketData";

export function useSimulation(
  enabled: boolean,
  step: Interval,
  closed: { bars: Bar[]; asOf: number; checked: number } | null,
  quote: Quote | null,
  good: boolean,
) {
  const [input, setInput] = useState<Input>(defaults);
  const [shown, setShown] = useState<Side | null>(null);
  const [, heartbeat] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setShown(null);
      return;
    }
    const timer = setInterval(() => heartbeat((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, [enabled]);
  const now = Date.now();
  const asOf = Math.floor(now / 1000 / step) * step;
  const status =
    !good || !quote || now - quote.at > 35000
      ? "현재가를 확인할 수 없어 가격 계산을 보류합니다."
      : !closed || closed.asOf !== asOf || now - closed.checked > 125000
        ? "마감된 봉을 확인하고 있습니다. 최신 데이터가 도착하면 자동으로 계산합니다."
        : null;
  const range = useMemo(
    () =>
      enabled && !status && closed ? measure(closed.bars, step, asOf) : null,
    [enabled, step, closed, status, asOf],
  );
  const terms = useMemo(() => parseTerms(input), [input]);
  const result = useMemo(
    () =>
      range && typeof terms !== "string"
        ? {
            long: scenario("long", range, terms),
            short: scenario("short", range, terms),
          }
        : null,
    [range, terms],
  );
  const reason =
    typeof terms === "string"
      ? terms
      : status ||
        (!range
          ? "연속된 마감 봉 20개와 유효한 변동폭이 있어야 계산할 수 있습니다."
          : null);
  const levels = enabled && shown ? (result?.[shown] ?? null) : null;
  function set(key: keyof Input, v: string) {
    setInput((prev) => ({ ...prev, [key]: v }));
  }
  return {
    input,
    set,
    terms,
    reason,
    result,
    range,
    shown,
    setShown,
    levels,
    reset: () => {
      setInput(defaults);
      setShown(null);
    },
  };
}

type State = ReturnType<typeof useSimulation>;
function AmountField({
  label,
  field,
  model,
  min,
  max,
  unit,
  precision,
}: {
  label: string;
  field: keyof Input;
  model: State;
  min: number;
  max: number;
  unit: string;
  precision: number;
}) {
  return (
    <label className="term">
      <span>{label}</span>
      <span className="termValue">
        <input
          type="number"
          aria-label={label}
          min={min}
          max={max}
          step={precision}
          inputMode={precision === 1 ? "numeric" : "decimal"}
          value={model.input[field]}
          onChange={(e) => model.set(field, e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
        />
        <b>{unit}</b>
      </span>
    </label>
  );
}
const pc = (v: number) => (v > 0 ? "+" : "") + v.toFixed(2) + "%";
function PriceCase({
  levels,
  side,
  range,
  terms,
  spot,
  shown,
  display,
}: {
  levels: Levels | null;
  side: Side;
  range: RangeInfo;
  terms: Terms;
  spot: number;
  shown: boolean;
  display: () => void;
}) {
  const { cash, won } = useMarket();
  const long = side === "long",
    label = long ? "롱" : "숏";
  if (!levels)
    return (
      <article className={"casePrice " + side}>
        <h3>{label}</h3>
        <p>
          이 조건으로는 유효한 {label} 가격을 계산할 수 없습니다. 목표 수익률과
          가격 단위를 확인하세요.
        </p>
      </article>
    );
  const { entry, profit, stop, even, netProfit, netLoss } = levels;
  const passed = long ? spot <= entry : spot >= entry;
  const beyond = profit > range.high || profit < range.low;
  const tight = Math.abs(entry - stop) < range.tr;
  return (
    <article
      className={
        "casePrice " + side + (won ? " won" : "") + (shown ? " showPrices" : "")
      }
    >
      <div className="caseHeader">
        <h3>
          {label} <span>{long ? "LONG" : "SHORT"}</span>
        </h3>
        <button
          aria-pressed={shown}
          onClick={display}
          aria-label={label + " 가격선 표시"}
        >
          <ChartCandlestick size={16} />
          {shown ? "가격선 숨기기" : "차트에 표시"}
        </button>
      </div>
      <div className="pricePoints">
        <div>
          <span>{terms.custom === null ? "진입 후보가" : "입력한 진입가"}</span>
          <strong>{cash(entry, 2)}</strong>
          <small>현재가 대비 {pc((entry / spot - 1) * 100)}</small>
        </div>
        <div>
          <span>목표 익절가</span>
          <strong className="up">{cash(profit, 2)}</strong>
          <small>순수익률 {pc(netProfit)}</small>
        </div>
        <div>
          <span>손절 기준가</span>
          <strong className="down">{cash(stop, 2)}</strong>
          <small>손실률 {pc(netLoss)}</small>
        </div>
      </div>
      <div className="breakEven">
        <span>
          손익분기점 <b>{cash(even, 2)}</b>
        </span>
        <span>
          손익비 <b>1 대 {Math.abs(netProfit / netLoss).toFixed(2)}</b>
        </span>
      </div>
      <div className="caseHints">
        {terms.custom === null && passed && (
          <span className="caution">현재가가 진입 후보를 이미 지났습니다.</span>
        )}
        {terms.custom !== null &&
          ((long && (spot >= profit || spot <= stop)) ||
            (!long && (spot <= profit || spot >= stop))) && (
            <span className="caution">
              현재가가 설정한 익절·손절 범위 밖입니다.
            </span>
          )}
        {tight && (
          <span className="caution">
            손절 폭이 최근 한 봉 평균 변동폭보다 좁습니다.
          </span>
        )}
        {beyond && (
          <span>
            익절가는 최근 20봉 {profit > range.high ? "고점 위" : "저점 아래"}에
            있습니다.
          </span>
        )}
        {!tight && !beyond && (
          <span>익절가는 최근 20봉의 고점과 저점 사이에 있습니다.</span>
        )}
      </div>
    </article>
  );
}
export function Scenarios({
  model,
  step,
  choose,
  spot,
  draw,
}: {
  model: State;
  step: Interval;
  choose: (t: Interval) => void;
  spot: number | null;
  draw: (d: Side) => void;
}) {
  const { cash } = useMarket();
  const { input, terms, result, range, reason } = model;
  const feeCost =
    typeof terms === "string" ? null : 2 * terms.leverage * terms.fee;
  const tf = intervals.find(([s]) => s === step)![1];
  return (
    <section className="simulator" aria-label="롱·숏 레버리지 시뮬레이션">
      <div className="card planSetup">
        <div className="planHeading">
          <h2>
            <SlidersHorizontal size={19} />
            롱·숏 시뮬레이션
          </h2>
          <div className="planActions">
            <label>
              <select
                aria-label="시뮬레이션 봉 간격"
                value={step}
                onChange={(e) => choose(Number(e.target.value) as Interval)}
              >
                {intervals.map(([s, n]) => (
                  <option key={s} value={s}>
                    {n}봉
                  </option>
                ))}
              </select>
              <ChevronDown size={15} />
            </label>
            <button
              onClick={model.reset}
              title="예시 설정으로 초기화"
              aria-label="시뮬레이션 초기화"
            >
              <RotateCcw size={16} />
              <span>초기화</span>
            </button>
          </div>
        </div>
        <div className="termGrid">
          <div className="leverageGroup">
            <AmountField
              label="레버리지"
              field="leverage"
              model={model}
              min={1}
              max={100}
              precision={1}
              unit="×"
            />
            <div
              className="multiple"
              role="group"
              aria-label="레버리지 빠른 선택"
            >
              {[1, 3, 5, 10, 20, 50].map((n) => (
                <button
                  key={n}
                  onClick={() => model.set("leverage", String(n))}
                  aria-pressed={+input.leverage === n}
                >
                  {n}×
                </button>
              ))}
            </div>
          </div>
          <AmountField
            label="목표 순수익률"
            field="profit"
            model={model}
            min={0.1}
            max={100}
            precision={0.01}
            unit="%"
          />
          <AmountField
            label="손실 기준"
            field="loss"
            model={model}
            min={0.1}
            max={80}
            precision={0.01}
            unit="%"
          />
          <AmountField
            label="편도 수수료율"
            field="fee"
            model={model}
            min={0}
            max={1}
            precision={0.0001}
            unit="%"
          />
        </div>
        <div className="customBar">
          <span>
            초기 증거금 기준 · 수수료는 예시값입니다.
            {feeCost !== null && (
              <span>
                {" "}
                가격이 같을 때 왕복 비용{" "}
                {feeCost.toLocaleString("ko-KR", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 4,
                })}
                %
              </span>
            )}
          </span>
          <div className="entryOverride">
            <label>
              진입가 직접 입력{" "}
              <span>
                <input
                  aria-label="진입가 직접 입력 USD"
                  type="number"
                  min={1}
                  step=".01"
                  placeholder="자동 계산"
                  value={input.custom}
                  inputMode="decimal"
                  onChange={(e) => model.set("custom", e.target.value)}
                />{" "}
                USD
              </span>
            </label>
            <button
              disabled={!spot}
              onClick={() => spot && model.set("custom", spot.toFixed(2))}
            >
              현재가
            </button>
            {input.custom !== "" && (
              <button onClick={() => model.set("custom", "")}>자동 복귀</button>
            )}
          </div>
        </div>
      </div>
      {reason ? (
        <div role="status" className="planPause">
          <TriangleAlert size={18} />
          {reason}
        </div>
      ) : (
        result &&
        range &&
        spot &&
        typeof terms !== "string" && (
          <>
            {feeCost !== null && feeCost >= terms.profit && (
              <div className="planPause">
                <TriangleAlert size={17} />
                가격 변동이 없어도 왕복 수수료가 증거금의 {feeCost.toFixed(2)}
                %로 목표 순수익률 이상입니다. 익절가에는 이 비용을 반영했습니다.
              </div>
            )}
            <div className="priceCases">
              {(["long", "short"] as const).map((side) => (
                <PriceCase
                  key={side}
                  levels={result[side]}
                  side={side}
                  range={range}
                  terms={terms}
                  spot={spot}
                  shown={model.shown === side}
                  display={() => draw(side)}
                />
              ))}
            </div>
          </>
        )
      )}
      <div className="planCaption">
        <Info size={16} />
        <span>
          Coinbase 현물 기준의 모의 가격입니다. 실제 선물 가격, 펀딩비, 체결
          오차, 유지증거금은 반영하지 않아 손절 전에 청산될 수 있습니다.
        </span>
      </div>
      <details className="mathDetails">
        <summary>
          <ChevronRight size={16} />
          계산 근거와 가정
          {range && (
            <span>
              {tf}봉 · {kstTime(range.asOf).slice(5, 16)} KST 마감 기준
            </span>
          )}
        </summary>
        <div>
          {range && (
            <p className="rangeFacts">
              최근 20봉 저점 <b>{cash(range.low, 2)}</b> · 고점{" "}
              <b>{cash(range.high, 2)}</b> · 최근 14봉 평균 변동폭{" "}
              <b>{cash(range.tr, 2)}</b>
            </p>
          )}
          <p>
            완전히 마감된 최근 20개 봉의 저점에 여유 폭을 더해 롱 후보를,
            고점에서 빼서 숏 후보를 계산합니다. 진행 중인 봉이나 과거에 커서를
            올린 봉은 기준을 바꾸지 않습니다. 진입가를 직접 입력하면 양쪽 모두
            그 가격을 사용합니다.
          </p>
          <p>
            여유 폭은 기준점에서 수수료를 뺀 허용 손실 폭의 절반, 최근 14봉 평균
            변동폭의 절반, 20봉 고저 차이의 ¼ 중 가장 작은 값입니다. 평균
            변동폭은 각 봉의 고가·저가와 직전 종가 중 최댓값과 최솟값의 차이를
            단순 평균합니다.
          </p>
          <p>
            가격 차이에 비례해 손익이 달라지는 선형 계약을 가정합니다. 초기
            증거금은 진입 금액을 레버리지로 나눈 값입니다. 진입·종료 금액에 각각
            수수료를 적용하고, 순손익을 초기 증거금으로 나눠 수익률을 구합니다.
            손익비는 기준 손실 대비 목표 순이익입니다.
          </p>
          <p>
            모든 설정은 비교용 예시이며 수익 가능성을 예측하거나 주문을 실행하지
            않습니다. 최소 가격 단위는 0.01 USD로 가정합니다. KRW는 동일한 USD
            가격을 일일 참고 환율로 환산합니다.
          </p>
          <p className="mathLinks">
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.bybit.com/en/help-center/article/Profit-Loss-calculations-USDT-Contract"
            >
              선형 계약 손익 계산
            </a>
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.bybit.com/help-center/article/FAQ-Order-Execution-and-Liquidation"
            >
              주문 체결과 청산
            </a>
            <a
              target="_blank"
              rel="noreferrer"
              href="https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr"
            >
              변동폭 계산 원리
            </a>
          </p>
        </div>
      </details>
    </section>
  );
}
