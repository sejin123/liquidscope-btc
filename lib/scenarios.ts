import type { Bar, Interval } from "./candles";

export type Side = "long" | "short";
export type Terms = {
  leverage: number;
  profit: number;
  loss: number;
  fee: number;
  custom: number | null;
};
export type RangeInfo = { high: number; low: number; tr: number; asOf: number };
export type Levels = {
  side: Side;
  entry: number;
  profit: number;
  stop: number;
  even: number;
  netProfit: number;
  netLoss: number;
};
export const defaults = {
  leverage: "5",
  profit: "10",
  loss: "5",
  fee: "0.05",
  custom: "",
};
export type Input = typeof defaults;
export function parseTerms(input: Input): Terms | string {
  const { leverage, profit, loss, fee, custom } = input;
  function valid(value: string, min: number, max: number, precision: number) {
    return (
      /^\d+(?:\.\d+)?$/.test(value) &&
      Number.isFinite(Number(value)) &&
      Number(value) >= min &&
      Number(value) <= max &&
      (value.split(".")[1]?.length || 0) <= precision
    );
  }
  if (!valid(leverage, 1, 100, 0))
    return "레버리지를 1~100 사이의 정수로 입력하세요.";
  if (!valid(profit, 0.1, 100, 2))
    return "목표 수익률은 0.1~100% 범위에서 소수 둘째 자리까지 입력하세요.";
  if (!valid(loss, 0.1, 80, 2))
    return "손실 기준은 0.1~80% 범위에서 소수 둘째 자리까지 입력하세요.";
  if (!valid(fee, 0, 1, 4))
    return "편도 수수료율은 0~1% 범위에서 소수 넷째 자리까지 입력하세요.";
  if (custom !== "" && !valid(custom, 1, 10000000, 2))
    return "직접 입력할 진입가는 1~10,000,000 USD 범위에서 소수 둘째 자리까지 입력하세요.";
  if (+loss <= 2 * +fee * +leverage + 1e-10)
    return "가격이 그대로여도 왕복 수수료가 손실 기준 이상입니다. 레버리지와 수수료 설정을 확인하세요.";
  return {
    leverage: +leverage,
    profit: +profit,
    loss: +loss,
    fee: +fee,
    custom: custom === "" ? null : +custom,
  };
}

// asOf is the start of the current bucket in UTC seconds. Do not include a partially observed candle.
export function measure(
  bars: Bar[],
  step: Interval,
  asOf: number,
): RangeInfo | null {
  const sample = bars.filter((b) => b.time < asOf).slice(-20);
  if (
    sample.length !== 20 ||
    sample.some(
      (b, i) =>
        b.time !== asOf - (20 - i) * step ||
        ![b.low, b.high, b.open, b.close].every(
          (v) => Number.isFinite(v) && v > 0,
        ) ||
        b.low > Math.min(b.open, b.close) ||
        b.high < Math.max(b.open, b.close),
    )
  )
    return null;
  const high = Math.max(...sample.map((b) => b.high)),
    low = Math.min(...sample.map((b) => b.low));
  let sum = 0;
  for (let i = 6; i < 20; i++) {
    const { high: h, low: l } = sample[i],
      prev = sample[i - 1].close;
    sum += Math.max(h, prev) - Math.min(l, prev);
  }
  if (high <= low || sum <= 0) return null;
  return { high, low, tr: sum / 14, asOf };
}
export function realized(
  entry: number,
  exit: number,
  side: Side,
  terms: Terms,
) {
  return (
    (100 *
      terms.leverage *
      ((side === "long" ? 1 : -1) * (exit - entry) -
        (terms.fee / 100) * (entry + exit))) /
    entry
  );
}
export function scenario(
  side: Side,
  range: RangeInfo,
  terms: Terms,
): Levels | null {
  const { leverage, fee, loss, profit } = terms,
    f = fee / 100;
  const sign = side === "long" ? 1 : -1;
  const anchor = side === "long" ? range.low : range.high;
  // The entry buffer uses half the adverse price move allowed at the range edge,
  // capped by a half mean true range and a quarter of the 20-bar range.
  const room = (anchor * (loss / (100 * leverage) - 2 * f)) / (1 - sign * f);
  if (room <= 0) return null;
  const offset = Math.min(range.tr / 2, (range.high - range.low) / 4, room / 2);
  const entry =
    Math.round((terms.custom ?? anchor + sign * offset) * 100) / 100;
  // Round each simulated fill toward the profitable direction to avoid increasing the configured loss.
  function exit(roe: number) {
    const x =
      (entry * (1 + sign * (f + roe / (100 * leverage)))) / (1 - sign * f);
    return (
      (sign === 1 ? Math.ceil(x * 100 - 1e-8) : Math.floor(x * 100 + 1e-8)) /
      100
    );
  }
  const tp = exit(profit),
    stop = exit(-loss),
    even = exit(0);
  if (
    ![entry, stop, tp, even].every((v) => v > 0 && Number.isFinite(v)) ||
    sign * (entry - stop) <= 0 ||
    sign * (tp - entry) <= 0
  )
    return null;
  return {
    side,
    entry,
    profit: tp,
    stop,
    even,
    netProfit: realized(entry, tp, side, terms),
    netLoss: realized(entry, stop, side, terms),
  };
}
