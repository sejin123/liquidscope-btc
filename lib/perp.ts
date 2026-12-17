import {
  defaults,
  parseTerms,
  measure,
  type Levels,
  type Terms,
  type Side,
  type RangeInfo,
} from "./scenarios.ts";
import type { HistoryData, Rules, Tier } from "./derivatives.ts";

export const initial = {
  ...defaults,
  fee: "0.055",
  balance: "1000",
  budget: "10",
  events: "1",
};
export type Settings = typeof initial;
export type Config = Terms & {
  balance: number;
  budget: number;
  events: number;
};
export type Position = Levels & {
  liquidation: number | null;
  quantity: number;
  notional: number;
  margin: number;
  cost: number;
  maintenance: number;
  tier: Tier;
  funding: number;
  pnlUp: number;
  pnlDown: number;
  unprotected: boolean;
  leverage: number;
  fee: number;
};
export function validate(input: Settings): Config | string {
  const t = parseTerms(input);
  if (typeof t === "string") return t.replace(" USD ", " USDT ");
  const money = (s: string) =>
    /^\d+(\.\d{1,2})?$/.test(s) && +s > 0 && +s <= 1e8;
  if (
    !money(input.balance) ||
    !money(input.budget) ||
    +input.budget > +input.balance
  )
    return "모의 자산과 허용 손실을 0.01~1억 USDT 안에서 입력하세요. 허용 손실은 자산 이하여야 합니다.";
  if (!/^[0-6]$/.test(input.events)) return "펀딩 횟수는 0~6회로 입력하세요.";
  return {
    ...t,
    balance: +input.balance,
    budget: +input.budget,
    events: +input.events,
  };
}
export const sign = (side: Side) => (side === "long" ? 1 : -1);
const clean = (n: number) => Number(n.toFixed(9));
export function liquidationPrice(
  q: number,
  entry: number,
  L: number,
  s: number,
  tiers: Tier[],
) {
  if (L === 1 && s === 1) return null;
  let floor = 0;
  for (const t of tiers) {
    const p =
      (q * entry * (1 - s / L) - s * t.deduction) / (q * (1 - s * t.mm));
    if (p > 0 && p * q > floor && p * q <= t.cap + 1e-6) return p;
    floor = t.cap;
  }
  return NaN;
}
// signed cost in USDT per BTC, positive if paid by the position.
export function net(s: number, e: number, x: number, f: number, cost: number) {
  return s * (x - e) - f * (x + e) - cost;
}
export function position(
  side: Side,
  r: RangeInfo,
  c: Config,
  rules: Rules,
  mark: number,
  rate: number,
): Position | string {
  const s = sign(side),
    L = c.leverage,
    f = c.fee / 100,
    tick = rules.tick;
  const anchor = s === 1 ? r.low : r.high;
  const H = s * mark * rate * c.events;
  const room = (anchor * (c.loss / (100 * L) - 2 * f) - H) / (1 - s * f);
  const buffer = Math.min(
    r.tr / 2,
    (r.high - r.low) / 4,
    Math.max(room, 0) / 2,
  );
  const E = clean(Math.round((c.custom ?? anchor + s * buffer) / tick) * tick);
  if (E <= 0) return "진입가가 최소 가격 단위보다 작습니다.";
  const exit = (roi: number) => {
    const x = (s * E + f * E + H + (roi * E) / (100 * L)) / (s - f);
    return clean(
      (s > 0 ? Math.ceil(x / tick - 1e-8) : Math.floor(x / tick + 1e-8)) * tick,
    );
  };
  const profit = exit(c.profit),
    stop = exit(-c.loss),
    even = exit(0);
  if (
    stop <= 0 ||
    profit <= 0 ||
    even <= 0 ||
    s * (E - stop) <= 0 ||
    s * (profit - E) <= 0
  )
    return "목표가나 손절가가 유효하지 않습니다. 펀딩비, 수수료, 손실 기준과 레버리지를 확인하세요.";
  const loss = net(s, E, stop, f, H),
    gain = net(s, E, profit, f, H);
  if (loss >= 0 || gain <= 0)
    return "거래소 호가 단위로 목표 손익을 계산할 수 없습니다.";
  const closeFee = E * (1 - s / L) * f;
  const order = E / L + E * f + closeFee;
  // Do not use future receipts as collateral or as spare risk capacity.
  const adverse = -net(s, E, stop, f, Math.max(H, 0));
  const maxTier = rules.tiers.filter((t) => t.max >= L).at(-1);
  if (!maxTier) return "거래소의 최대 레버리지 초과";
  const bound = Math.min(
    c.budget / adverse,
    c.balance / (order + Math.max(0, H)),
    rules.max,
    maxTier.cap / Math.max(E, mark),
  );
  const q = clean(Math.floor(bound / rules.lot + 1e-9) * rules.lot);
  if (q < rules.min || q * E < rules.minValue)
    return (
      "모의 자산 또는 허용 손실이 최소 주문 기준에 부족합니다. 최소 수량 " +
      rules.min +
      " BTC"
    );
  const tier = rules.tiers.find((t) => q * mark <= t.cap + 1e-6);
  const liq = liquidationPrice(q, E, L, s, rules.tiers);
  if (!tier || tier.max < L || (liq !== null && !Number.isFinite(liq)))
    return "포지션이 확인된 유지증거금 구간을 벗어났습니다.";
  return {
    entry: E,
    side,
    profit,
    stop,
    even,
    netLoss: (loss * L * 100) / E,
    netProfit: (gain * L * 100) / E,
    quantity: q,
    notional: E * q,
    margin: (E * q) / L,
    cost: q * order,
    maintenance: q * mark * tier.mm - tier.deduction + q * closeFee,
    tier,
    liquidation: liq,
    funding: H * q,
    pnlUp: q * gain,
    pnlDown: q * loss,
    unprotected: liq !== null && s * (stop - liq) <= 0,
    leverage: L,
    fee: f,
  };
}

type Deal = {
  start: number;
  end: number;
  entry: number;
  exit: number;
  reason: string;
  funding: number;
  pnl: number;
  fees: number;
  qty: number;
};
export function backtest(h: HistoryData, c: Config, rules: Rules, side: Side) {
  const s = sign(side),
    deals: Deal[] = [],
    curve = [c.balance];
  let active: Position | null = null,
    from = 0,
    paid = 0,
    balance = c.balance,
    peak = balance,
    mdd = 0,
    streak = 0,
    maxStreak = 0,
    skipped = 0;
  for (let i = 20; i < h.bars.length; i++) {
    const b = h.bars[i],
      m = h.marks[i],
      last = i === h.bars.length - 1;
    if (!m || m.time !== b.time)
      throw Error("체결가와 표시가격 시각이 다릅니다.");
    if (active)
      paid += s * active.quantity * m.open * (h.rates.get(b.time) ?? 0);
    else {
      const r = measure(h.bars.slice(i - 20, i), 3600, b.time);
      if (!r) {
        skipped++;
        continue;
      }
      const v = position(
        side,
        r,
        { ...c, custom: null, balance, events: 0 },
        rules,
        m.open,
        0,
      );
      if (typeof v === "string") {
        skipped++;
        continue;
      }
      if (b.low > v.entry || b.high < v.entry || s * (b.open - v.entry) < 0)
        continue;
      active = v;
      from = b.time;
      paid = 0;
    }
    const p = active;
    const liquid =
      p.liquidation !== null &&
      (s > 0 ? m.low <= p.liquidation : m.high >= p.liquidation);
    const stopped = s > 0 ? b.low <= p.stop : b.high >= p.stop;
    // On an entry bar a prior high/low cannot prove a profitable fill after entry.
    const target =
      from === b.time
        ? s * (b.close - p.profit) >= 0
        : s > 0
          ? b.high >= p.profit
          : b.low <= p.profit;
    if (!liquid && !stopped && !target && !last) continue;
    const reason = liquid
      ? "청산"
      : stopped
        ? "손절"
        : target
          ? "익절"
          : "기간 종료";
    const x = liquid
      ? p.entry * (1 - s / c.leverage)
      : stopped
        ? s > 0
          ? Math.min(p.stop, b.open)
          : Math.max(p.stop, b.open)
        : target
          ? p.profit
          : b.close;
    const fees = p.fee * (x + p.entry) * p.quantity;
    const pnl = (x - p.entry) * s * p.quantity - fees - paid;
    deals.push({
      start: from,
      end: b.time,
      entry: p.entry,
      exit: x,
      reason,
      funding: paid,
      pnl,
      fees,
      qty: p.quantity,
    });
    balance += pnl;
    curve.push(balance);
    peak = Math.max(peak, balance);
    mdd = Math.max(mdd, ((peak - balance) / peak) * 100);
    streak = pnl < 0 ? streak + 1 : 0;
    maxStreak = Math.max(streak, maxStreak);
    active = null;
    if (balance <= 0) break;
  }
  const wins = deals.filter((d) => d.pnl > 0).length;
  return {
    deals,
    curve,
    skipped,
    wins,
    maxStreak,
    mdd,
    returnPct: (balance / c.balance - 1) * 100,
    pnl: balance - c.balance,
    winPct: deals.length ? (wins / deals.length) * 100 : null,
    fees: deals.reduce((v, d) => v + d.fees, 0),
    funding: deals.reduce((v, d) => v + d.funding, 0),
    liquidations: deals.filter((d) => d.reason === "청산").length,
  };
}
export function crossed(before: number, now: number, target: number) {
  return (
    (before < target && now >= target) || (before > target && now <= target)
  );
}
