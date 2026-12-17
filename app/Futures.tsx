"use client";
import { AITrader } from "./AITrader";
import { PerpChart } from "./PerpChart";
import { useLiveBars } from "./usePrices";
import { useRef, useState, useMemo, useEffect, type ReactNode } from "react";
import {
  ChartCandlestick,
  SlidersHorizontal,
  Activity,
  Bot,
  BookOpen,
  Bell,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  History,
  TriangleAlert,
} from "lucide-react";
import { useMarket, FxNote, Threshold } from "./MarketData";
import { surgeAt } from "../lib/analysis";

import { kstTime, intervals, type Interval, type Bar } from "../lib/candles";
import { indicators, marketUrl, type Tick } from "../lib/derivatives";
import {
  initial,
  validate,
  position,
  sign,
  type Settings,
  type Position,
} from "../lib/perp";
import { measure, type Side } from "../lib/scenarios";
import { useFutures, type LedgerState } from "./usePerp";
import {
  Replay,
  Ledger,
  sideName,
  color,
  signed,
  charge,
  num,
} from "./PerpRecords";

const menus = [
  ["futures", "시장 분석", Activity],
  ["plan", "롱·숏 계산", SlidersHorizontal],
  ["ai", "AI 모의매매", Bot],
  ["backtest", "백테스트", History],
  ["journal", "알림·일지", BookOpen],
] as const;
export const suite: string[] = menus.map(([id]) => id);
const sides = ["long", "short"] as const;
function Timeframe({
  step,
  choose,
}: {
  step: Interval;
  choose: (v: Interval) => void;
}) {
  return (
    <label className="fSelect">
      <select
        aria-label="선물 봉 간격"
        value={step}
        onChange={(e) => choose(+e.target.value as Interval)}
      >
        {intervals.map(([i, label]) => (
          <option value={i} key={i}>
            {label}봉
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </label>
  );
}
function Params({
  value,
  set,
  testing,
  tick,
  children,
}: {
  value: Settings;
  set: (a: Settings) => void;
  testing: boolean;
  tick: Tick | null;
  children?: ReactNode;
}) {
  function put(key: keyof Settings, v: string) {
    set({ ...value, [key]: v });
  }
  function field(k: keyof Settings, label: string, unit: string) {
    return (
      <label className="term">
        <span>{label}</span>
        <span className="termValue">
          <input
            aria-label={label}
            type="number"
            inputMode={
              k === "leverage" || k === "events" ? "numeric" : "decimal"
            }
            step={k === "leverage" || k === "events" ? 1 : "any"}
            value={value[k]}
            onFocus={(e) => e.target.select()}
            onChange={(e) => put(k, e.target.value)}
          />
          <b>{unit}</b>
        </span>
      </label>
    );
  }
  return (
    <section className="card planSetup simulator">
      <div className="planHeading">
        <h2>
          <SlidersHorizontal size={18} />
          {testing ? "전략 설정" : "격리 포지션 계산"}
        </h2>
        <div className="planActions">
          {children}
          <button
            onClick={() => set(initial)}
            aria-label="선물 설정 초기화"
            title="예시 설정으로 초기화"
          >
            <RotateCcw size={15} />
            <span>초기화</span>
          </button>
        </div>
      </div>
      <div className="termGrid">
        <div className="leverageGroup">
          {field("leverage", "레버리지", "×")}
          <div className="multiple">
            {[1, 3, 5, 10, 20, 50].map((l) => (
              <button
                key={l}
                aria-pressed={+value.leverage === l}
                onClick={() => put("leverage", String(l))}
              >
                {l}×
              </button>
            ))}
          </div>
        </div>
        {field("profit", "목표 순수익률", "%")}
        {field("loss", "손실 기준", "%")}
        {field("fee", "편도 수수료", "%")}
      </div>
      <div className={"fFields" + (testing ? " testing" : "")}>
        {field("balance", "모의 자산", "USDT")}
        {field("budget", "허용 손실액", "USDT")}
        {!testing && (
          <>
            {field("events", "예상 펀딩 횟수", "회")}
            <div className="fEntry">
              <label className="term">
                <span>진입가 직접 입력</span>
                <span className="termValue">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    aria-label="진입가 직접 입력 USDT"
                    placeholder="자동 계산"
                    value={value.custom}
                    onChange={(e) => put("custom", e.target.value)}
                  />
                  <b>USDT</b>
                </span>
              </label>
              {value.custom ? (
                <button onClick={() => put("custom", "")}>자동 복귀</button>
              ) : (
                <button
                  disabled={!tick}
                  onClick={() => tick && put("custom", String(tick.price))}
                >
                  현재가
                </button>
              )}
            </div>
          </>
        )}
      </div>
      <p className="fNote">
        수익률과 손실 기준은 초기 증거금 대비 비율입니다.{" "}
        {testing
          ? "직접 입력한 진입가는 제외하고 시간마다 후보가를 다시 계산합니다."
          : "펀딩 횟수는 보유 중 예상하는 정산 횟수입니다. 정산 전에 닫는 경우 0을 입력하세요."}{" "}
        수수료는 예시입니다.
      </p>
    </section>
  );
}
function Candidate({
  v,
  draw,
  active,
  state,
  auto,
  side,
  tr,
}: {
  v: Position | string;
  draw: () => void;
  active: boolean;
  state: LedgerState;
  auto: boolean;
  side: Side;
  tr: number;
}) {
  const { cash, won, fx } = useMarket();
  const label = sideName(side),
    tick = state.tick!;
  if (typeof v === "string")
    return (
      <article className={"casePrice " + side}>
        <h3>{label}</h3>
        <p className="fMessage">{v}</p>
      </article>
    );
  const p = v;
  const scaled = (x: number) => (won ? cash(x) : num(x));
  const pl = (x: number) =>
    signed(x) +
    (fx.data
      ? " · " + (x > 0 ? "+" : "") + num(x * fx.data.rate, 0) + "원"
      : "");
  const distance =
    p.liquidation === null ? null : (p.liquidation / tick.mark - 1) * 100;
  const passed = sign(side) * (tick.price - p.entry) <= 0;
  const unsafe =
    p.liquidation !== null && sign(side) * (tick.mark - p.liquidation) <= 0;
  return (
    <article
      className={
        "casePrice " +
        side +
        (won ? " won" : "") +
        (active ? " showPrices" : "")
      }
    >
      <div className="caseHeader">
        <h3>
          {label}
          <span>{side.toUpperCase()}</span>
        </h3>
        <button
          aria-pressed={active}
          onClick={draw}
          aria-label={label + " 가격선 표시"}
        >
          <ChartCandlestick size={16} />
          {active ? "가격선 숨기기" : "차트에 표시"}
        </button>
      </div>
      <div className="pricePoints">
        <div>
          <span>{auto ? "진입 후보가" : "입력 진입가"}</span>
          <strong>{scaled(p.entry)}</strong>
          <small>현재가 대비 {signed((p.entry / tick.price - 1) * 100)}%</small>
        </div>
        <div>
          <span>목표 익절가</span>
          <strong className="up">{scaled(p.profit)}</strong>
          <small>순수익 {signed(p.netProfit)}%</small>
        </div>
        <div>
          <span>손절 기준가</span>
          <strong className="down">{scaled(p.stop)}</strong>
          <small>손실 {signed(p.netLoss)}%</small>
        </div>
      </div>
      <div className="fLiq">
        <span>예상 청산가</span>
        <b>{p.liquidation ? scaled(p.liquidation) : "양의 가격 없음"}</b>
        {distance !== null && <small>표시가격 대비 {signed(distance)}%</small>}
      </div>
      <dl className="fLines">
        <div>
          <dt>수량 · 포지션 가치</dt>
          <dd>
            {p.quantity} BTC · {num(p.notional)}
          </dd>
        </div>
        <div>
          <dt>초기 증거금 · 필요 자금</dt>
          <dd>
            {num(p.margin)} · {num(p.cost)}
          </dd>
        </div>
        <div>
          <dt>유지증거금 · {p.tier.id}구간</dt>
          <dd>
            {num(p.maintenance)} ({num(p.tier.mm * 100, 3)}%)
          </dd>
        </div>
        <div>
          <dt>예상 펀딩비</dt>
          <dd>{charge(p.funding)}</dd>
        </div>
        <div>
          <dt>손익분기점 · 손익비</dt>
          <dd>
            {scaled(p.even)} · 1 대 {num(Math.abs(p.netProfit / p.netLoss))}
          </dd>
        </div>
        <div>
          <dt>익절 시 순손익</dt>
          <dd className="up">{pl(p.pnlUp)}</dd>
        </div>
        <div>
          <dt>손절 시 순손익</dt>
          <dd className="down">{pl(p.pnlDown)}</dd>
        </div>
      </dl>
      <div className="caseHints">
        {unsafe ? (
          <span className="caution">
            현재 표시가격이 이미 예상 청산선을 지났습니다.
          </span>
        ) : p.unprotected ? (
          <span className="caution">
            손절 전에 청산될 수 있습니다. 손절 시 손익을 보장할 수 없습니다.
          </span>
        ) : null}
        {auto && passed && (
          <span className="caution">
            현재가가 진입 후보가에 닿았거나 이미 지났습니다.
          </span>
        )}
        {Math.abs(p.stop - p.entry) < tr && (
          <span className="caution">
            손절 폭이 최근 한 봉 평균 변동폭보다 좁습니다.
          </span>
        )}
      </div>
      <div className="fTools">
        <Bell size={15} />
        <span>알림</span>
        {(
          [
            ["진입", p.entry],
            ["익절", p.profit],
            ["손절", p.stop],
          ] as const
        ).map(([l, price]) => (
          <button
            key={l}
            aria-label={label + " " + l + " 알림"}
            onClick={() => state.watch(label + " " + l, price)}
          >
            {l}
          </button>
        ))}
        <button
          disabled={unsafe}
          onClick={() => state.paper(p)}
          aria-label={label + " 일지에 기록"}
        >
          <BookOpen size={14} />
          일지에 기록
        </button>
      </div>
    </article>
  );
}
function Stats({
  bars,
  step,
  asOf,
}: {
  bars: Bar[];
  step: Interval;
  asOf: number;
}) {
  const v = indicators(bars, step, asOf);
  if (!v)
    return <p className="fMessage">연속된 마감 봉이 60개 이상 필요합니다.</p>;
  const cells = [
    [
      "RSI · 14",
      num(v.rsi),
      v.rsi >= 70 ? "과매수 구간" : v.rsi <= 30 ? "과매도 구간" : "중립 구간",
    ],
    [
      "MACD · 12/26/9",
      signed(v.macd),
      "신호선 " +
        signed(v.signal) +
        " · " +
        (v.macd > v.signal ? "상단" : v.macd < v.signal ? "하단" : "일치"),
    ],
    [
      "이동평균 · 20 / 60",
      num(v.sma20, 1) + " / " + num(v.sma60, 1),
      v.sma20 > v.sma60
        ? "단기선이 장기선 위"
        : v.sma20 < v.sma60
          ? "단기선이 장기선 아래"
          : "두 평균 일치",
    ],
    [
      "상대 거래량",
      v.rv === null ? "—" : num(v.rv, 2) + "배",
      "직전 20봉 평균 대비",
    ],
    ["평균 변동폭 · 14", num(v.atrPct, 3) + "%", "종가 대비 ATR"],
  ];
  return (
    <div className="fSignals">
      {cells.map(([label, value, note]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
          <small>{note}</small>
        </div>
      ))}
    </div>
  );
}
function Spikes() {
  const { rows, threshold, cash } = useMarket();
  const spikes = [...rows.keys()]
    .sort((a, b) => b - a)
    .map((time) => ({ time, v: surgeAt(rows, time, threshold) }))
    .filter(({ v }) => v?.hit);
  return (
    <section className="card fPanel">
      <div className="fHeading">
        <h2>
          <Activity size={18} />
          대규모 청산 감지
        </h2>
        <Threshold />
      </div>
      <p className="fNote">
        XOOMAR의 OKX·Gate.io·HTX 합계가 직전 24시간의 시간당 평균 대비{" "}
        {threshold}배 이상인 구간입니다. 가장 최근 5건을 표시합니다.
      </p>
      {spikes.length ? (
        spikes.slice(0, 5).map(({ time, v }) => (
          <a href={"#price?hour=" + time / 1000} className="fRow" key={time}>
            <b>{kstTime(time / 1000).slice(5, 16)} KST</b>
            <span className="fHighlight">{num(v!.ratio, 1)}배</span>
            <span>롱 {cash(v!.item.longUsd)}</span>
            <span>숏 {cash(v!.item.shortUsd)}</span>
            <span className="fLink">현물 차트</span>
          </a>
        ))
      ) : (
        <p className="fNote">
          {rows.size < 25
            ? "비교할 청산 이력이 부족합니다."
            : "비교 가능한 기록 중 해당 구간이 없습니다."}
        </p>
      )}
    </section>
  );
}
export function Futures({
  view,
  state,
  icon,
}: {
  view: string;
  state: LedgerState;
  icon: ReactNode;
}) {
  const [step, choose] = useState<Interval>(3600);
  const [settings, set] = useState(initial),
    [shown, show] = useState<Side | null>(null);
  const target = useRef<HTMLDivElement>(null);
  const { tick, feed, retry } = state;
  const { candles, closed, risk, spec, split, settled } = useFutures(
    step,
    state.refresh,
  );
  const { cash, won } = useMarket();
  const displayed = tick || feed.data;
  const previous =
    settled.data &&
    !settled.error &&
    spec &&
    Date.now() - settled.data.time < spec.interval
      ? settled.data
      : null;
  const testing = view === "backtest",
    planning = view === "plan",
    analysis = view === "futures";
  const data =
    split.data && !split.error && Date.now() - split.data.time < 7300000
      ? split.data
      : null;
  const chartStep = candles.data?.step ?? step;
  const bars = useLiveBars(
    candles.data?.bars ?? null,
    chartStep,
    candles.data?.at ?? 0,
    tick,
  );
  const range = useMemo(
    () => (closed ? measure(closed.bars, step, closed.start) : null),
    [closed, step],
  );
  const conf = useMemo(() => validate(settings), [settings]);
  const plans = useMemo(
    () =>
      !planning || !range || !tick || !spec || typeof conf === "string"
        ? null
        : {
            long: position("long", range, conf, spec, tick.mark, tick.funding),
            short: position(
              "short",
              range,
              conf,
              spec,
              tick.mark,
              tick.funding,
            ),
          },
    [range, spec, conf, tick, planning],
  );
  const active = shown && plans ? plans[shown] : null;
  useEffect(() => {
    show(null);
  }, [view]);
  function draw(side: Side) {
    if (shown === side) {
      show(null);
      return;
    }
    show(side);
    requestAnimationFrame(() =>
      target.current?.scrollIntoView({ block: "start" }),
    );
  }
  const problem =
    feed.error ||
    ((analysis || planning) && candles.error) ||
    ((planning || testing || view === "ai") && risk.error);
  return (
    <div className="prices derivatives fStack">
      <div className="fTop">
        <div className="fAsset">
          <div className="assetName">
            {icon}
            <h1>비트코인 무기한</h1>
            <span className="pair">BTCUSDT</span>
            <a
              href="https://www.bybit.com/trade/usdt/BTCUSDT"
              target="_blank"
              rel="noreferrer"
            >
              Bybit <ExternalLink size={13} />
            </a>
          </div>
          <div className="fPrice">
            {displayed
              ? won
                ? cash(displayed.price)
                : num(displayed.price, 1)
              : "—"}
            <small>{won ? "KRW" : "USDT"}</small>
            {displayed && (
              <span className={color(displayed.change)}>
                {signed(displayed.change)}%
              </span>
            )}
          </div>
          <div className="fTime">
            <i className={tick ? "good" : ""} />
            {tick ? "최근 체결가" : "시세 확인 중"}{" "}
            {displayed && kstTime(displayed.at / 1000).slice(11) + " KST"}
            <button
              onClick={retry}
              title="다시 조회"
              aria-label="선물 다시 조회"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>
        <div className="fTicker">
          <div>
            <span>표시가격</span>
            <strong>
              {displayed
                ? won
                  ? cash(displayed.mark)
                  : num(displayed.mark)
                : "—"}
            </strong>
            <small>강제 청산 기준</small>
          </div>
          <div>
            <span>예상 펀딩비율</span>
            <strong className={displayed ? color(displayed.funding) : ""}>
              {displayed ? signed(displayed.funding * 100, 6) + "%" : "—"}
            </strong>
            <small>
              {displayed
                ? kstTime(displayed.next / 1000).slice(5, 16) + " KST"
                : "다음 정산"}
            </small>
          </div>
          <div>
            <span>미결제약정</span>
            <strong>{displayed ? num(displayed.oi, 1) : "—"}</strong>
            <small>BTC · {displayed?.single ? "단측" : "합산"}</small>
          </div>
          <div>
            <span>롱 / 숏 계좌</span>
            <strong>
              {data ? (
                <>
                  <em className="up">{num(data.long * 100, 1)}%</em> /{" "}
                  <em className="down">{num(data.short * 100, 1)}%</em>
                </>
              ) : (
                "—"
              )}
            </strong>
            <small>
              {data
                ? kstTime(data.time / 1000).slice(11, 16) + " KST · 1시간"
                : "계좌 비율 미확인"}
            </small>
          </div>
        </div>
      </div>
      {won && <FxNote />}
      <div className="fTabs" role="group" aria-label="선물 메뉴">
        {menus.map(([id, label, Icon]) => (
          <a
            key={id}
            href={"#" + id}
            aria-label={label}
            aria-current={view === id ? "page" : undefined}
          >
            <Icon size={17} />
            <span>{label}</span>
            <span className="fCompact">
              {
                {
                  futures: "시장",
                  plan: "롱·숏",
                  ai: "AI 매매",
                  backtest: "백테스트",
                  journal: "일지",
                }[id]
              }
            </span>
            {id === "journal" && !!state.waiting.length && (
              <b>{state.waiting.length}</b>
            )}
          </a>
        ))}
      </div>
      {(problem || (feed.data && !tick)) && (
        <div className="fMessage" role="status">
          {problem || "현재 시세를 다시 확인하고 있습니다."} 이전에 확인한 값은
          지연될 수 있습니다. <button onClick={retry}>다시 시도</button>
        </div>
      )}
      {(planning || analysis) && (
        <div className="fSettle">
          <span>
            직전 확정 펀딩비율{" "}
            <b>{previous ? signed(previous.rate * 100, 6) + "%" : "확인 중"}</b>{" "}
            {previous && kstTime(previous.time / 1000).slice(5, 16) + " KST"}
          </span>
          <span>
            {spec && "정산 간격 " + spec.interval / 3600000 + "시간 · "}
            {tick
              ? tick.funding > 0
                ? "다음 정산은 롱 지급 예상"
                : tick.funding < 0
                  ? "다음 정산은 숏 지급 예상"
                  : "예상 펀딩 없음"
              : "예상치 확인 중"}
          </span>
        </div>
      )}
      {state.memory && (
        <div className="fMessage">
          이 브라우저에서 저장이 차단되어 현재 탭에서만 기록을 유지합니다.
        </div>
      )}
      {analysis && (
        <section className="card fPanel">
          <div className="fHeading">
            <h2>
              <Activity size={19} />
              시장 지표
            </h2>
            <Timeframe step={step} choose={choose} />
          </div>
          {closed ? (
            <Stats bars={closed.bars} step={step} asOf={closed.start} />
          ) : (
            <p className="fNote">최근 마감 봉을 확인하고 있습니다.</p>
          )}
          <details className="fDetails">
            <summary>
              <ChevronDown size={15} />
              지표 읽는 법{" "}
              {closed &&
                "· " + kstTime(closed.start).slice(5, 16) + " KST 마감"}
            </summary>
            <p>
              RSI는 최근 상승·하락 강도를 0~100으로 보여줍니다. 70과 30을 구간
              경계로 사용합니다. MACD는 단기와 장기 지수이동평균의 차이이며
              신호선은 MACD의 9봉 지수평균입니다. 이동평균은 마감 종가의 단순
              평균입니다.
            </p>
            <p>
              상대 거래량은 마감 봉 거래량을 직전 20봉 평균과 비교합니다. ATR은
              직전 종가와 고저 차이를 반영한 진폭을 14봉 기준으로 평활한
              값입니다. 지표는 최근 최대 250개 마감 봉을 사용합니다.
            </p>
            <p>
              미결제약정은 아직 종료되지 않은 계약의 수량입니다. 계좌 비율은
              보유 방향별 계좌 수의 비중이며 거래 금액 비중과 다릅니다. 양의
              펀딩비율에서는 롱이 숏에 지급하고 음수이면 반대입니다.
            </p>
          </details>
        </section>
      )}
      {(planning || testing) && (
        <Params
          value={settings}
          set={(v) => {
            set(v);
            if (v === initial) show(null);
          }}
          testing={testing}
          tick={tick}
        >
          {planning && <Timeframe step={step} choose={choose} />}
        </Params>
      )}
      {planning && (
        <>
          {typeof conf === "string" ? (
            <p className="fMessage" role="status">
              {conf}
            </p>
          ) : !plans || !range ? (
            <p className="fMessage">
              {!tick
                ? "최신 시세"
                : !spec
                  ? "유지증거금 구간"
                  : "마감된 20개 연속 봉"}{" "}
              확인 전까지 모의 계산을 보류합니다.
            </p>
          ) : (
            <div className="priceCases">
              {sides.map((side) => (
                <Candidate
                  key={side}
                  side={side}
                  state={state}
                  draw={() => draw(side)}
                  v={plans[side]}
                  active={shown === side}
                  auto={!settings.custom}
                  tr={range.tr}
                />
              ))}
            </div>
          )}
          <div className="fCaveat">
            <TriangleAlert size={16} />
            격리 모의 계산 ·{" "}
            {won
              ? "가격은 KRW로 환산하고 비용과 손익은 USDT로 표시합니다."
              : "가격과 손익의 단위는 USDT입니다."}{" "}
            펀딩과 표시가격이 변하면 실제 청산가·손익이 달라질 수 있습니다.
            주문은 실행되지 않습니다.
          </div>
          <details className="fDetails">
            <summary>
              <ChevronDown size={15} />
              진입·청산·펀딩 계산 근거{" "}
              {range && "· " + kstTime(range.asOf).slice(5, 16) + " KST 마감"}
            </summary>
            {range && (
              <p>
                최근 20봉 저점 {num(range.low)} · 고점 {num(range.high)} · 14봉
                평균 진폭 {num(range.tr)} USDT
              </p>
            )}
            <p>
              롱은 저점 위, 숏은 고점 아래에 후보가를 둡니다. 여유 폭은 고저
              차의 ¼, 평균 진폭의 절반, 경계에서 수수료와 예상 펀딩을 제외한
              손실 허용 폭의 절반 중 가장 작은 값입니다. 후보가와 입력가는
              거래소 호가에 맞춥니다.
            </p>
            <p>
              초기 증거금은 포지션 가치를 배율로 나눈 값입니다. 필요 자금에는
              초기 증거금 외에 진입 수수료와 파산가 기준 예상 종료 수수료가
              포함됩니다. 자산과 손실 한도, 주문 상한을 만족하도록 수량을
              내림합니다. 수취 예정인 펀딩은 수량을 늘리는 데 쓰지 않습니다.
            </p>
            {spec && (
              <p>
                조회된 {spec.tiers.length}개 유지증거금 구간 · 호가 {spec.tick}{" "}
                USDT · 수량 단위 {spec.lot} BTC · 정산 간격{" "}
                {num(spec.interval / 3600000, 1)}시간
              </p>
            )}
            <p>
              펀딩은 현재 표시가격 × 수량 × 예상 펀딩비율 × 입력 횟수로
              추정합니다. 실제 정산마다 비율과 가격은 변합니다. 익절가, 손절가와
              손익분기점에는 진입·종료 수수료와 펀딩을 반영합니다.
            </p>
            <p>
              유지증거금은 현재 표시가격 기준 포지션 가치에 구간별 비율을 곱하고
              공제액을 뺀 후 예상 종료 수수료를 더합니다. 청산가에서는 해당
              가격의 구간을 다시 찾습니다. 추가 증거금이 없고 펀딩은 가용 잔고로
              처리한다고 가정합니다. 교차 증거금, 잔고 부족 시 증거금 차감, 체결
              오차, 다른 주문은 제외합니다.
            </p>
            <p>
              차트에 표시한 가격은 시세에 맞춰 재계산됩니다. 알림과 일지에는
              버튼을 누를 때의 가격이 고정됩니다. 알림은 이 사이트를 보고 있는
              동안 브라우저 안에 표시됩니다.
            </p>
          </details>
        </>
      )}
      {(analysis || planning) && bars && (
        <div ref={target} className="fPlot">
          <PerpChart
            market={analysis}
            tick={tick}
            bars={bars}
            step={chartStep}
            choose={choose}
            levels={typeof active === "string" ? null : active}
            hide={() => show(null)}
          />
        </div>
      )}
      {analysis && <Spikes />}
      {view === "ai" && (
        <AITrader
          chart={{ bars, step: chartStep, choose, issue: candles.error, retry }}
          spec={spec}
          tick={tick}
          refresh={state.refresh}
        />
      )}
      {testing && <Replay settings={settings} spec={spec} />}
      {view === "journal" && <Ledger state={state} spec={spec} />}
      <div className="fSources">
        <span>Bybit BTCUSDT · 1 USDT ≈ 1 USD로 환산</span>
        {[
          [marketUrl("tickers"), "시세"],
          [marketUrl("risk-limit"), "위험 구간"],
          [
            "https://www.bybit.com/en/help-center/article/UTA-Trading-Rules-Liquidation-Process",
            "청산 공식",
          ],
          [
            "https://www.bybit.com/en/help-center/article/Funding-fee-calculation",
            "펀딩 정산",
          ],
        ].map(([url, l]) => (
          <a key={url} href={url} target="_blank" rel="noreferrer">
            {l}
            <ExternalLink size={12} />
          </a>
        ))}
      </div>
    </div>
  );
}
