import type { Signal } from "./ai.ts";
import type { Bar } from "./candles.ts";
import type { Rules } from "./derivatives.ts";
import { liquidationPrice, net, sign, type Position } from "./perp.ts";

export type PartialFill = {
  at: number;
  price: number;
  qty: number;
  fees: number;
  funding: number;
  pnl: number;
};
export type Review = {
  at: number;
  title: string;
  message: string;
  stop: number;
  profit: number;
};
export type Managed = {
  partial?: PartialFill;
  reviews?: Review[];
  initialStop?: number;
  initialProfit?: number;
};
export type Active = Managed & {
  p: Position;
  start: number;
  paid: number;
  signal: Signal;
  neutral?: number;
  opposed?: number;
};

export type FastReview = { signal: Signal; move: number; threshold: number };
// Exclude the candle being judged from its volatility benchmark. For a
// mid-candle entry only price movement after the fill counts as a shock.
export function fastReview(
  bars: Bar[],
  k: number,
  signal: Signal,
  held?: Active,
): FastReview {
  const closed = bars[k - 1];
  const base =
    held && held.start > closed.time ? held.p.entry : bars[k - 2].close;
  let tr = 0;
  for (let j = k - 15; j < k - 1; j++) {
    const prior = bars[j - 1].close;
    tr += Math.max(bars[j].high, prior) - Math.min(bars[j].low, prior);
  }
  return {
    signal,
    move: (closed.close / base - 1) * 100,
    threshold: Math.max(0.45, (150 * tr) / 14 / bars[k - 2].close),
  };
}

const clean = (n: number) => Number(n.toFixed(9));
const show = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 4 });
const count = (s: Signal) => (s.side === "long" ? s.up : s.down);

export type Strategy = "adaptive" | "hourly" | "initial" | "quarter";
export function fourHourDirection(bars: Bar[], i: number) {
  if (i < 4) return null;
  const end = bars[i - 1].time + 3600;
  const boundary = Math.floor(end / 14400) * 14400;
  const last = i - 1 - (end - boundary) / 3600;
  if (last < 3 || !Number.isInteger(last)) return null;
  for (let k = 0; k < 4; k++)
    if (bars[last - k].time !== boundary - (k + 1) * 3600) return null;
  const delta = bars[last].close - bars[last - 3].open;
  return delta > 0 ? "long" : delta < 0 ? "short" : null;
}
// i is the first candle NOT known in full. Only closed periods contribute to a turn.
export function confirmationGap(
  s: Signal,
  bars: Bar[],
  i: number,
  strategy: Strategy,
) {
  if (!s.side || i < 4) return "확정된 방향이나 봉이 부족합니다.";
  if (count(s) < 28) return "같은 방향의 사례가 28건 미만입니다.";
  const d = sign(s.side),
    close = bars[i - 1].close;
  if (d * s.edge < 0.3) return "해당 방향의 평균 변동률이 0.30%에 못 미칩니다.";
  if (
    d * (close - bars[i - 2].close) <= 0 ||
    d * (close - bars[i - 4].close) <= 0
  )
    return "최근 1시간과 3시간의 방향이 신호와 모두 일치하지는 않습니다.";
  if (strategy !== "hourly" && fourHourDirection(bars, i) !== s.side)
    return "최근 확정 4시간봉이 신호와 일치하지 않습니다.";
  return null;
}

export function realize(
  p: Position,
  at: number,
  price: number,
  qty: number,
  funding: number,
): PartialFill {
  const fees = (p.entry + price) * qty * p.fee;
  return {
    at,
    price,
    qty,
    funding,
    fees,
    pnl: net(sign(p.side), p.entry, price, p.fee, 0) * qty - funding,
  };
}

// A single partial fill is kept with the open position. The final trade aggregates
// both fills under its original start time, which is also the ledger's unique key.
function reduce(
  a: Active,
  price: number,
  mark: number,
  t: number,
  rules: Rules,
) {
  const p = a.p,
    d = sign(p.side);
  const size = clean(
    Math.floor(p.quantity / (2 * rules.lot) + 1e-9) * rules.lot,
  );
  const left = clean(p.quantity - size);
  if (
    size <= 0 ||
    left <= 0 ||
    [size, left].some(
      (q) =>
        q < rules.min ||
        q * price < rules.minValue ||
        Math.abs(q / rules.lot - Math.round(q / rules.lot)) > 1e-6,
    )
  )
    return null;
  const liq = liquidationPrice(left, p.entry, p.leverage, d, rules.tiers);
  const tier = rules.tiers.find((v) => v.cap >= left * mark);
  if (
    !tier ||
    p.leverage > tier.max ||
    (liq !== null &&
      (!Number.isFinite(liq) ||
        d * (mark - liq) <= 0 ||
        d * (p.stop - liq) <= 0))
  )
    return null;
  const part = realize(p, t, price, size, (a.paid * size) / p.quantity);
  if (part.pnl <= 0) return null;
  a.partial = part;
  a.paid -= part.funding;
  const closeFee = p.entry * (1 - d / p.leverage) * p.fee;
  a.p = {
    ...p,
    quantity: left,
    tier,
    liquidation: liq,
    notional: left * p.entry,
    margin: (left * p.entry) / p.leverage,
    cost: left * (p.entry / p.leverage + p.entry * p.fee + closeFee),
    maintenance: left * mark * tier.mm - tier.deduction + left * closeFee,
  };
  return part;
}

type Result = {
  active: Active;
  review: Review;
  close?: "전략 종료" | "반전 종료" | "급변 종료" | "단기 종료";
};
export function reassess(
  prev: Active,
  s: Signal,
  bars: Bar[],
  i: number,
  rules: Rules,
  t: number,
  price: number,
  mark: number,
  allowEntry: boolean,
  strategy: Strategy,
  fast?: FastReview,
): Result {
  const hourly = !fast || t % 3600 === 0;
  const against = !!fast?.signal.side && fast.signal.side !== prev.p.side;
  const a: Active = {
    ...prev,
    p: { ...prev.p },
    initialStop: prev.initialStop ?? prev.p.stop,
    initialProfit: prev.initialProfit ?? prev.p.profit,
    neutral: !hourly
      ? (prev.neutral ?? 0)
      : s.side
        ? 0
        : (prev.neutral ?? 0) + 1,
    ...(fast ? { opposed: against ? (prev.opposed ?? 0) + 1 : 0 } : {}),
  };
  const p = a.p,
    d = sign(p.side);
  const h4 = fourHourDirection(bars, i);
  const context =
    strategy === "adaptive" || strategy === "quarter"
      ? " · 확정 4시간봉 " +
        (h4 === "long" ? "상승" : h4 === "short" ? "하락" : "중립")
      : "";
  const fastText = fast
    ? "15분 " +
      (fast.move > 0 ? "+" : "") +
      fast.move.toFixed(2) +
      "% · 급변 기준 ±" +
      fast.threshold.toFixed(2) +
      "% · 단기 " +
      (fast.signal.side
        ? (fast.signal.side === "long" ? "롱 " : "숏 ") +
          count(fast.signal) +
          "/40건"
        : "관망") +
      (against ? " (반대 " + a.opposed + "회)" : "") +
      " · "
    : "";
  const note = (
    title: string,
    message: string,
    close?: Result["close"],
  ): Result => {
    const review = {
      at: t,
      title,
      message: fastText + message + context,
      stop: a.p.stop,
      profit: a.p.profit,
    };
    a.reviews = [...(prev.reviews ?? []), review];
    return { active: a, review, close };
  };
  const strength =
    (fast ? "1시간 " : "") +
    (s.side
      ? (s.side === "long" ? "롱" : "숏") +
        " " +
        count(s) +
        "/40건 · 평균 " +
        s.edge.toFixed(2) +
        "%"
      : "방향 불명확" + (hourly ? " " + a.neutral + "회" : ""));
  if (fast && d * fast.move <= -fast.threshold)
    return note(
      "급변 종료",
      "보유 방향에 불리한 급변으로 다음 시가에 종료합니다.",
      "급변 종료",
    );
  if (against && (a.opposed ?? 0) >= 2)
    return note(
      "단기 종료",
      "15분봉에서 두 번 연속 반대 신호가 나와 종료합니다.",
      "단기 종료",
    );
  const gap =
    confirmationGap(s, bars, i, strategy) ??
    (fast?.signal.side && fast.signal.side !== s.side
      ? "15분봉이 반대 신호입니다."
      : null);
  if (hourly && s.side && s.side !== p.side) {
    const flip = allowEntry && !gap;
    const reason = flip
      ? "최근 1·3시간 흐름도 반대 방향이어서 기존 포지션을 닫고 반대 진입 조건을 확인합니다."
      : allowEntry
        ? "반대 신호로 종료하고 재진입을 보류합니다. " + gap
        : "반대 신호로 종료합니다. 신규 진입은 중지 상태입니다.";
    const label = flip ? "반전 종료" : "전략 종료";
    return note(label, strength + " · " + reason, label);
  }
  if (hourly && (a.neutral ?? 0) >= 2)
    return note(
      "전략 종료",
      "두 번 연속 방향을 확인하지 못해 시가에 종료합니다. " + s.reason,
      "전략 종료",
    );

  const risk = -net(d, p.entry, a.initialStop!, p.fee, 0);
  const perUnit = net(d, p.entry, price, p.fee, a.paid / p.quantity);
  const progress = risk > 0 ? perUnit / risk : 0;
  const favorable = (v: number) =>
    clean(
      (d > 0
        ? Math.ceil(v / rules.tick - 1e-8)
        : Math.floor(v / rules.tick + 1e-8)) * rules.tick,
    );
  const actions: string[] = [],
    reasons: string[] = [];
  const weakHourly =
    !s.side ||
    count(s) <= count(a.signal) - 5 ||
    Math.abs(s.edge) <= Math.abs(a.signal.edge) * 0.6;
  const weak = weakHourly || against;
  if (weakHourly)
    reasons.push(
      !s.side
        ? s.reason
        : "진입 시 " +
            count(a.signal) +
            "/40건 · 평균 " +
            a.signal.edge.toFixed(2) +
            "% 대비 신호 약화",
    );
  if (against) reasons.push("단기 신호가 보유 방향과 반대입니다.");
  const surge = fast && d * fast.move >= fast.threshold;
  if (progress >= 0.5 || (surge && progress >= 0.25)) {
    const holdCost = Math.max(0, a.paid / p.quantity);
    const even = favorable(((d + p.fee) * p.entry + holdCost) / (d - p.fee));
    const lock = progress >= 1 ? perUnit / 2 : 0;
    const stop = favorable(
      ((d + p.fee) * p.entry + holdCost + lock) / (d - p.fee),
    );
    if (
      d * (stop - p.stop) > 0 &&
      d * (price - stop) > 0 &&
      d * (p.profit - stop) > 0
    ) {
      actions.push("수익 보호");
      reasons.push(
        (surge ? "유리한 급변으로 " : "") +
          "손절가 " +
          show(p.stop) +
          " → " +
          show(stop),
      );
      p.stop = stop;
      p.even = even;
    }
    if (weak && progress >= 0.5 && !a.partial) {
      const part = reduce(a, price, mark, t, rules);
      if (part) {
        actions.push("부분 익절");
        reasons.push(
          "신호 약화로 " +
            show(part.qty) +
            " BTC를 " +
            show(price) +
            "에 정리해 " +
            show(part.pnl) +
            " USDT 실현",
        );
      } else reasons.push("주문 단위 또는 증거금 조건으로 분할 생략");
    }
    if (
      hourly &&
      !weak &&
      progress >= 0.75 &&
      p.profit === a.initialProfit &&
      d * (p.stop - p.entry) > 0
    ) {
      const target = favorable(p.profit + d * 0.5 * risk);
      if (gap) reasons.push("목표 유지 · " + gap);
      else if (d * (target - p.profit) > 0) {
        actions.push("목표 확대");
        reasons.push(
          "추세 지속으로 익절가 " + show(p.profit) + " → " + show(target),
        );
        p.profit = target;
      }
    }
  }
  const r = a.p;
  r.funding = a.paid;
  r.pnlDown = net(d, r.entry, r.stop, r.fee, 0) * r.quantity - a.paid;
  r.pnlUp = net(d, r.entry, r.profit, r.fee, 0) * r.quantity - a.paid;
  r.netLoss = (100 * r.pnlDown) / r.margin;
  r.netProfit = (100 * r.pnlUp) / r.margin;
  if (!actions.length)
    reasons.push(
      weak
        ? "다음 마감 봉에서 신호를 다시 확인합니다."
        : "기존 방향이 유효해 목표가와 손절가를 유지합니다.",
    );
  return note(
    actions.join(" · ") || "보유 유지",
    [strength, ...reasons].join(" · "),
  );
}
