import {
  confirmationGap,
  fastReview,
  reassess,
  realize,
  type Active,
  type Managed,
  type Strategy,
} from "./adaptive.ts";
import type { Bar } from "./candles";
import type { HistoryData, QuarterData, Rules, Tick } from "./derivatives";
import { measure, type Side } from "./scenarios.ts";
import { net, position, sign, type Position } from "./perp.ts";

export const HOUR = 3600,
  QUARTER = 900,
  REPLAY_QUARTERS = 38 * 96,
  SEED = 1000,
  FEE = 0.055,
  COUNT = 40;

export type Preferences = {
  seed: number;
  mode: "auto" | "fixed";
  // Accounts saved before the range control have a lower bound of 1.
  minLeverage?: number;
  leverage: number;
};
export const defaults: Preferences = Object.freeze({
  seed: SEED,
  mode: "auto",
  leverage: 5,
});
export function validPreferences(v: unknown): v is Preferences {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const { seed, mode, leverage, minLeverage } = v as Partial<Preferences>;
  const hasMinimum = Object.hasOwn(v, "minLeverage");
  return (
    Object.keys(v).length === (hasMinimum ? 4 : 3) &&
    ["seed", "mode", "leverage"].every((k) => Object.hasOwn(v, k)) &&
    typeof seed === "number" &&
    seed >= 10 &&
    seed <= 1_000_000 &&
    Number(seed.toFixed(2)) === seed &&
    (mode === "auto" || mode === "fixed") &&
    typeof leverage === "number" &&
    Number.isInteger(leverage) &&
    leverage >= 1 &&
    leverage <= 20 &&
    (!hasMinimum ||
      (mode === "auto" &&
        typeof minLeverage === "number" &&
        Number.isInteger(minLeverage) &&
        minLeverage >= 1 &&
        minLeverage <= leverage))
  );
}
export function leverageLabel(p: Preferences) {
  const min = p.minLeverage ?? 1;
  if (p.mode === "fixed") return "고정 " + p.leverage + "×";
  return (
    "AI 자동 · " + (min === p.leverage ? "" : min + "~") + p.leverage + "×"
  );
}
function settings(prefs: Preferences) {
  if (!validPreferences(prefs))
    throw Error(
      "가상 자금은 10~1,000,000 USDT 범위에서 소수 둘째 자리까지, 배율은 1~20 사이의 정수로 설정하세요.",
    );
  return { ...prefs };
}

const WINDOW = 720,
  HOLD = 4,
  WARM = 24 + WINDOW + HOLD;
const clip = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
export type Signal = {
  side: Side | null;
  atr: number;
  up: number;
  down: number;
  edge: number;
  leverage: number;
  risk: number;
  loss: number;
  profit: number;
  reason: string;
};

function features(bars: Bar[], i: number) {
  const last = bars[i - 1],
    c = last.close;
  let tr = 0,
    v = 0,
    mean = 0;
  for (let k = i - 20; k < i; k++) {
    const b = bars[k];
    v += b.volume ?? 0;
    mean += b.close;
    if (k >= i - 14)
      tr +=
        Math.max(b.high, bars[k - 1].close) -
        Math.min(b.low, bars[k - 1].close);
  }
  const atr = (100 * tr) / 14 / c,
    scale = Math.max(tr / 14, c * 0.0005);
  const momentum = (n: number) =>
    (c - bars[i - 1 - n].close) / (scale * Math.sqrt(n));
  return {
    atr,
    values: [
      momentum(1),
      momentum(3),
      momentum(12),
      (c - mean / 20) / (scale * 2.5),
      Math.log1p(atr * 4),
      Math.log1p((20 * (last.volume ?? 0)) / Math.max(v, 1e-9)),
    ],
  };
}

// A rolling k-nearest-neighbors regression. At i the newest known outcome
// ends on i-1. No current open, future normalizer or unclosed wick is a feature.
export function model(
  h: Pick<HistoryData, "bars">,
  prefs: Preferences = defaults,
) {
  const bars = h.bars,
    base = settings(prefs),
    cache = new Map<number, ReturnType<typeof features>>();
  function at(i: number) {
    if (!cache.has(i)) cache.set(i, features(bars, i));
    return cache.get(i)!;
  }
  function observe(i: number) {
    if (i < WARM || i > bars.length)
      throw Error("학습에 필요한 1시간봉이 부족합니다.");
    const { atr, values } = at(i);
    const sample: { distance: number; move: number }[] = [];
    for (let j = i - HOLD - WINDOW + 1; j <= i - HOLD; j++) {
      const other = at(j).values;
      let distance = 0;
      for (let k = 0; k < values.length; k++)
        distance += (values[k] - other[k]) ** 2;
      if (sample.length === COUNT && sample[COUNT - 1].distance <= distance)
        continue;
      let slot = sample.length;
      while (slot > 0 && sample[slot - 1].distance > distance) slot--;
      sample.splice(slot, 0, {
        distance,
        move: 100 * (bars[j + HOLD - 1].close / bars[j].open - 1),
      });
      if (sample.length > COUNT) sample.pop();
    }
    const neighbors = sample;
    const up = neighbors.filter((n) => n.move > 0).length,
      down = neighbors.filter((n) => n.move < 0).length;
    const edge =
      neighbors.reduce((sum, n) => sum + clip(n.move, -3, 3), 0) / COUNT;
    return { atr, up, down, edge };
  }
  // A server run may evaluate many accounts on the same market snapshot.
  // Share only the market observations; each account applies its own settings.
  const observations = new Map<number, ReturnType<typeof observe>>();
  return (i: number, override?: Preferences): Signal => {
    const {
      mode,
      leverage: limit,
      minLeverage: floor = 1,
    } = override === undefined ? base : settings(override);
    if (!observations.has(i)) observations.set(i, observe(i));
    const { atr, up, down, edge } = observations.get(i)!;
    const support = edge > 0 ? up : down;
    const skip =
      atr < 0.03
        ? "가격 움직임이 너무 작아 기다립니다."
        : atr > 2.5
          ? "한 시간 변동 폭이 커서 진입을 쉽니다."
          : support < 24
            ? "평균 방향과 같은 사례가 24건 미만입니다."
            : Math.abs(edge) < FEE * 2 + 0.04
              ? "유사 구간의 평균 움직임이 수수료와 여유 폭을 넘지 못했습니다."
              : "";
    if (skip)
      return {
        atr,
        up,
        down,
        edge,
        side: null,
        leverage: 0,
        risk: 0,
        loss: 0,
        profit: 0,
        reason: skip,
      };
    const side = edge > 0 ? "long" : "short";
    const strength = clip(
      (support - 24) / 24 + (Math.abs(edge) - 0.15) / 1.4,
      0,
      1,
    );
    const damp = Math.max(1, atr / 0.38);
    const leverage =
      mode === "fixed"
        ? limit
        : clip(
            Math.round(((1.5 + 3.5 * strength) * (limit / 5)) / damp),
            floor,
            limit,
          );
    const risk = clip((0.4 + 0.6 * strength) / Math.sqrt(damp), 0.2, 1);
    const loss = Math.max(0.32, 1.2 * atr + 2 * FEE) * leverage;
    const profit = loss * (1.25 + 0.65 * strength);
    return {
      side,
      atr,
      up,
      down,
      edge,
      leverage,
      risk,
      loss,
      profit,
      reason:
        COUNT +
        "건 중 " +
        support +
        "건이 " +
        (side === "long" ? "상승" : "하락") +
        "했습니다. " +
        (mode === "fixed"
          ? "설정한 " + limit + "배로 손실 한도에 맞춰 수량을 계산합니다."
          : "설정한 " +
            (floor === limit ? "" : floor + "~") +
            limit +
            "배 범위에서 방향 일치도와 변동성을 반영해 " +
            leverage +
            "배를 선택했습니다."),
    };
  };
}

export type Deal = Managed & {
  exitAtOpen?: boolean;
  start: number;
  end: number;
  side: Side;
  entry: number;
  exit: number;
  fees: number;
  funding: number;
  pnl: number;
  reason: string;
  leverage: number;
  qty: number;
  signal: Signal;
  stop: number;
  profit: number;
};
type Event = { at: number; title: string; message: string };
export type Book = {
  prefs: Preferences;
  running: boolean;
  started: number;
  cursor: number;
  balance: number;
  active: Active | null;
  deals: Deal[];
  events: Event[];
};
function blank(start: number, prefs: Preferences): Book {
  return {
    prefs: settings(prefs),
    running: true,
    started: start,
    cursor: 0,
    balance: prefs.seed,
    active: null,
    deals: [],
    events: [],
  };
}
function copy(book: Book): Book {
  return {
    ...book,
    prefs: settings(book.prefs ?? defaults),
    active: book.active ? { ...book.active } : null,
    deals: [...book.deals],
    events: [...book.events],
  };
}
function log(book: Book, at: number, title: string, message: string) {
  book.events.unshift({ at, title, message });
  if (book.events.length > 60) book.events.pop();
}
export function proposal(
  h: HistoryData,
  i: number,
  s: Signal,
  balance: number,
  rules: Rules,
  price: number,
  mark: number,
) {
  if (!s.side) return s.reason;
  const range = measure(
    h.bars.slice(i - 20, i),
    HOUR,
    h.bars[i - 1].time + HOUR,
  );
  if (!range) return "유효한 가격 범위를 확인할 수 없어 쉽니다.";
  const result = position(
    s.side,
    range,
    {
      leverage: s.leverage,
      fee: FEE,
      profit: s.profit,
      loss: s.loss,
      events: 0,
      custom: price,
      budget: (balance * s.risk) / 100,
      balance: balance * 0.6,
    },
    rules,
    mark,
    0,
  );
  if (typeof result === "string") return result;
  if (
    result.unprotected ||
    -result.pnlDown > balance * 0.01 + 1e-7 ||
    (result.liquidation !== null &&
      sign(result.side) * (mark - result.liquidation) <= 0)
  )
    return "손실 한도나 청산가 조건을 충족하지 못했습니다.";
  return result;
}
function decide(
  b: Book,
  h: HistoryData,
  i: number,
  signal: Signal,
  rules: Rules,
  at: number,
  price: number,
  mark: number,
) {
  const p = proposal(h, i, signal, b.balance, rules, price, mark);
  if (typeof p === "string") {
    log(b, at, "관망", p);
    return;
  }
  b.active = {
    p,
    start: at,
    paid: 0,
    signal,
    initialStop: p.stop,
    initialProfit: p.profit,
  };
  log(
    b,
    at,
    (p.side === "long" ? "롱" : "숏") + " " + p.leverage + "× 진입",
    signal.reason,
  );
}

function finish(
  b: Book,
  end: number,
  exit: number,
  reason: string,
  exitAtOpen = false,
) {
  const {
    p,
    start,
    paid,
    signal,
    partial,
    reviews,
    initialStop,
    initialProfit,
  } = b.active!;
  const { entry, side, leverage, profit, stop } = p;
  const tail = realize(p, end, exit, p.quantity, paid);
  const pnl = tail.pnl + (partial?.pnl ?? 0);
  b.deals.push({
    entry,
    exit,
    start,
    end,
    side,
    leverage,
    profit,
    stop,
    reason,
    signal,
    pnl,
    qty: Number((p.quantity + (partial?.qty ?? 0)).toFixed(9)),
    fees: tail.fees + (partial?.fees ?? 0),
    funding: paid + (partial?.funding ?? 0),
    ...(exitAtOpen ? { exitAtOpen } : {}),
    ...(partial ? { partial } : {}),
    ...(reviews ? { reviews } : {}),
    initialStop: initialStop ?? p.stop,
    initialProfit: initialProfit ?? p.profit,
  });
  // Partial profit was credited when that leg filled.
  b.balance += tail.pnl;
  log(
    b,
    end,
    reason,
    (side === "long" ? "롱" : "숏") +
      " " +
      leverage +
      "× · 합산 순손익 " +
      (pnl >= 0 ? "+" : "") +
      pnl.toFixed(2) +
      " USDT",
  );
  b.active = null;
  if (b.balance <= 0) b.running = false;
}

// An initial mid-hour fill cannot be stopped by a wick from before it existed.
function settle(b: Book, bar: Bar, m: Bar, step = HOUR) {
  if (!b.active) return;
  const { p, start } = b.active,
    s = sign(p.side);
  const partial = start > bar.time;
  const riskMark = partial ? m.close : s > 0 ? m.low : m.high;
  const worst = partial ? bar.close : s > 0 ? bar.low : bar.high;
  const best = partial ? bar.close : s > 0 ? bar.high : bar.low;
  const end = bar.time + step;
  if (p.liquidation !== null && s * (riskMark - p.liquidation) <= 0)
    finish(b, end, p.entry * (1 - s / p.leverage), "청산");
  else if (s * (worst - p.stop) <= 0) {
    const first = partial ? bar.close : bar.open;
    finish(
      b,
      end,
      s * (first - p.stop) < 0 ? first : p.stop,
      s * (p.stop - p.entry) > 0 ? "보호 종료" : "손절",
    );
  } else if (s * (best - p.profit) >= 0) finish(b, end, p.profit, "익절");
  else if (end - Math.floor(start / HOUR) * HOUR >= HOLD * HOUR)
    finish(b, end, bar.close, "시간 종료");
}
type Predictor = ReturnType<typeof model>;
function openStep(
  b: Book,
  h: HistoryData,
  i: number,
  rules: Rules,
  predict: ReturnType<typeof model>,
  strategy: Strategy,
  quarter?: { opening: QuarterData["opening"]; k: number; predict: Predictor },
) {
  const t = quarter?.opening.time ?? h.end - (h.bars.length - i) * HOUR;
  const open =
    quarter?.opening ??
    (i < h.bars.length
      ? { time: h.bars[i].time, price: h.bars[i].open, mark: h.marks[i].open }
      : h.opening);
  if (!open || open.time !== t || !(open.mark > 0 && open.price > 0))
    throw Error("시간별 시가를 확인한 뒤 다시 시도합니다.");
  b.cursor = t;
  const a = b.active;
  if (!a) {
    if (!b.running || t % HOUR !== 0) return;
    const next = predict(i, b.prefs);
    const prior = b.deals.at(-1);
    const gap =
      strategy !== "initial" &&
      prior?.end === t &&
      next.side &&
      prior.side !== next.side &&
      confirmationGap(next, h.bars, i, strategy);
    if (gap) {
      log(
        b,
        t,
        "관망",
        "직전 거래와 반대 방향으로 재진입을 보류합니다. " + gap,
      );
      return;
    }
    decide(b, h, i, next, rules, t, open.price, open.mark);
    return;
  }

  const p = a.p,
    d = sign(p.side);
  a.paid += d * p.quantity * open.mark * (h.rates.get(t) ?? 0);
  if (strategy === "initial") {
    log(b, t, "보유 유지", "기존 익절가와 손절가를 유지합니다.");
    return;
  }
  // Check gaps against the old orders before the next open can move them.
  if (p.liquidation !== null && d * (open.mark - p.liquidation) <= 0) {
    finish(b, t, p.entry * (1 - d / p.leverage), "청산", true);
    return;
  }
  if (d * (open.price - p.stop) <= 0) {
    finish(
      b,
      t,
      open.price,
      d * (p.stop - p.entry) > 0 ? "보호 종료" : "손절",
      true,
    );
    return;
  }
  if (d * (open.price - p.profit) >= 0) {
    finish(b, t, p.profit, "익절", true);
    return;
  }
  const next = predict(i, b.prefs);
  const { active, review, close } = reassess(
    a,
    next,
    h.bars,
    i,
    rules,
    t,
    open.price,
    open.mark,
    b.running,
    strategy,
    quarter
      ? fastReview(h.quarters!.bars, quarter.k, quarter.predict(quarter.k), a)
      : undefined,
  );
  if (!a.partial && active.partial) b.balance += active.partial.pnl;
  b.active = active;
  if (close) {
    finish(b, t, open.price, close, true);
    b.events[0].message += " · " + review.message;
    if (close === "반전 종료" && b.running)
      decide(b, h, i, next, rules, t, open.price, open.mark);
    return;
  }
  log(b, t, review.title, review.message);
}
// Use the hourly model only up to the last completed hour. Lower-timeframe
// executions are shared by replay and server catch-up, including the last open.
function quarterSteps(
  b: Book,
  h: HistoryData,
  rules: Rules,
  predict: Predictor,
  until: number,
  simulated: boolean,
  fast: Predictor,
) {
  const q = h.quarters!;
  const first = q.bars.length - (q.end - b.cursor) / QUARTER;
  const last = q.bars.length - (q.end - until) / QUARTER;
  const hourlyIndex = (t: number) =>
    h.bars.length - (h.end - Math.floor(t / HOUR) * HOUR) / HOUR;
  if (
    q.end % QUARTER !== 0 ||
    Math.floor(q.end / HOUR) * HOUR !== h.end ||
    q.opening.time !== q.end ||
    !Number.isInteger(first) ||
    first < WARM ||
    first >= last ||
    last > q.bars.length ||
    hourlyIndex(b.cursor) < WARM ||
    q.bars.length !== q.marks.length ||
    q.bars.some(
      (bar, j) =>
        bar.time !== q.end - (q.bars.length - j) * QUARTER ||
        bar.time !== q.marks[j]?.time,
    )
  )
    throw Error(
      "15분 체결가와 표시가격 이력이 불완전해 기존 거래 상태를 유지합니다.",
    );
  function inspect(k: number) {
    const opening =
      k === q.bars.length
        ? q.opening
        : {
            time: q.bars[k].time,
            price: q.bars[k].open,
            mark: q.marks[k].open,
          };
    openStep(b, h, hourlyIndex(opening.time), rules, predict, "quarter", {
      opening,
      k,
      predict: fast,
    });
  }
  if (simulated) inspect(first);
  for (let j = first; j < last; j++) {
    const end = q.bars[j].time + QUARTER;
    b.cursor = end;
    // A migrated hourly snapshot can precede its mid-hour fill.
    if (b.active && end <= b.active.start) continue;
    settle(b, q.bars[j], q.marks[j], QUARTER);
    if (!b.running && !b.active) break;
    if (!simulated || j + 1 < last) inspect(j + 1);
  }
  if (simulated && b.active)
    finish(b, until, q.bars[last - 1].close, "기간 종료");
  return b;
}
function check(h: HistoryData) {
  if (
    h.bars.length < WARM ||
    h.marks.length !== h.bars.length ||
    h.bars.some(
      (v, i) =>
        v.time !== h.end - (h.bars.length - i) * HOUR ||
        h.marks[i]?.time !== v.time,
    )
  )
    throw Error(
      "체결가와 표시가격의 1시간봉이 연속되지 않아 거래를 보류합니다.",
    );
}
export function begin(
  h: HistoryData,
  rules: Rules,
  tick: Tick,
  book?: Book,
  prefs: Preferences = defaults,
): Book {
  check(h);
  const time = tick.at / 1000;
  const cursor = h.quarters?.end ?? h.end;
  if (
    !(
      time >= cursor &&
      time < cursor + (h.quarters ? QUARTER : HOUR) &&
      Math.floor(cursor / HOUR) * HOUR === h.end &&
      tick.price > 0 &&
      tick.mark > 0
    )
  )
    throw Error("현재 시세와 차트의 기준 시각이 다릅니다.");
  if (book?.running) return book;
  const b = book ? copy(advance(h, rules, book)) : blank(time, prefs);
  if (b.balance <= 0) throw Error("모의 잔고가 부족합니다.");
  const alreadySeen = b.cursor >= h.end;
  b.running = true;
  b.cursor = cursor;
  log(
    b,
    time,
    book ? "자동매매 재개" : "자동매매 시작",
    "가상 자금으로만 거래합니다.",
  );
  if (!b.active && !alreadySeen)
    decide(
      b,
      h,
      h.bars.length,
      model(h, b.prefs)(h.bars.length),
      rules,
      time,
      tick.price,
      tick.mark,
    );
  return b;
}
export function pause(book: Book): Book {
  return { ...book, running: false };
}
export function advance(
  h: HistoryData,
  rules: Rules,
  book: Book,
  predict: ReturnType<typeof model> = model(h),
  strategy: Strategy = h.quarters ? "quarter" : "adaptive",
  fast?: Predictor,
): Book {
  if (
    (!book.running && !book.active) ||
    book.cursor === (strategy === "quarter" ? h.quarters?.end : h.end)
  )
    return book;
  check(h);
  if (strategy === "quarter") {
    if (!h.quarters) throw Error("15분봉 시세를 확인할 수 없습니다.");
    return quarterSteps(
      copy(book),
      h,
      rules,
      predict,
      h.quarters.end,
      false,
      fast ?? model(h.quarters),
    );
  }
  const first = h.bars.findIndex((v) => v.time === book.cursor);
  if (first < WARM)
    throw Error(
      "저장된 시점부터의 시세가 부족해 자동매매를 보류했습니다. 기존 기록은 유지됩니다.",
    );
  const b = copy(book);
  for (let i = first; i < h.bars.length; i++) {
    settle(b, h.bars[i], h.marks[i]);
    if (!b.running && !b.active) {
      b.cursor = h.bars[i].time + HOUR;
      break;
    }
    openStep(b, h, i + 1, rules, predict, strategy);
  }
  return b;
}
export function replay(
  h: HistoryData,
  rules: Rules,
  days: number,
  prefs: Preferences = defaults,
  strategy: Strategy = h.quarters ? "quarter" : "adaptive",
  predict: ReturnType<typeof model> = model(h),
) {
  check(h);
  const first = h.bars.length - days * 24;
  if (first < WARM || !Number.isInteger(first) || days <= 0)
    throw Error("과거 모의매매 기간을 확인하세요.");
  const b = blank(h.bars[first].time, prefs);
  if (strategy === "quarter") {
    if (!h.quarters) throw Error("15분봉 시세를 확인할 수 없습니다.");
    b.cursor = b.started;
    quarterSteps(b, h, rules, predict, h.end, true, model(h.quarters));
    b.running = false;
    return b;
  }
  for (let i = first; i < h.bars.length; i++) {
    openStep(b, h, i, rules, predict, strategy);
    settle(b, h.bars[i], h.marks[i]);
    if (!b.running) break;
  }
  if (b.active) finish(b, h.end, h.bars.at(-1)!.close, "기간 종료");
  b.running = false;
  return b;
}
