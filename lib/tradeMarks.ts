import type { Book } from "./ai.ts";
import { bucket, intervals, type Bar, type Interval } from "./candles.ts";

export type TradePoint = {
  bar: number;
  at: number;
  start: number;
  kind: "entry" | "partial" | "exit";
  side: "long" | "short";
  leverage: number;
  price: number;
  reason: string;
  pnl: number | null;
  active: boolean;
  exitAtOpen?: boolean;
};
export type TradeFlag = TradePoint & {
  count: number;
  highlight: boolean;
  label: string;
  position: "aboveBar" | "belowBar";
};

const chronological = (a: TradePoint, b: TradePoint) =>
  a.bar - b.bar || a.at - b.at || a.start - b.start;

// Strategic exits and reductions execute at the next open. Intrabar exits
// are instead reported at the end of the candle in which they occurred.
const markerTime = (
  p: Pick<TradePoint, "at" | "kind" | "reason" | "exitAtOpen">,
) =>
  p.kind === "exit" &&
  !p.exitAtOpen &&
  p.reason !== "전략 종료" &&
  p.reason !== "반전 종료"
    ? p.at - 1
    : p.at;

export function tradePoints(
  book: Book | null,
  bars: Bar[],
  step: Interval,
): TradePoint[] {
  if (!book || !bars.length) return [];
  const available = new Set(bars.map((b) => b.time));
  const points: TradePoint[] = [];
  function add(event: Omit<TradePoint, "bar">) {
    const bar = bucket(markerTime(event), step);
    if (
      available.has(bar) &&
      Number.isFinite(event.start) &&
      Number.isFinite(event.price) &&
      event.price > 0
    )
      points.push({ ...event, bar });
  }
  function fills(
    start: number,
    p: { side: TradePoint["side"]; leverage: number; entry: number },
    active: boolean,
    partial?: Book["deals"][number]["partial"],
  ) {
    add({
      kind: "entry",
      start,
      at: start,
      side: p.side,
      leverage: p.leverage,
      price: p.entry,
      reason: "진입",
      pnl: null,
      active,
    });
    if (
      partial &&
      partial.at >= start &&
      partial.qty > 0 &&
      Number.isFinite(partial.pnl)
    ) {
      add({
        kind: "partial",
        start,
        at: partial.at,
        side: p.side,
        leverage: p.leverage,
        price: partial.price,
        reason: "부분 익절",
        pnl: partial.pnl,
        active,
      });
    }
  }
  for (const d of book.deals) {
    fills(
      d.start,
      d,
      false,
      d.partial && d.partial.at <= d.end ? d.partial : undefined,
    );
    if (d.end > d.start)
      add({
        kind: "exit",
        start: d.start,
        at: d.end,
        side: d.side,
        leverage: d.leverage,
        price: d.exit,
        reason: d.reason,
        ...(d.exitAtOpen ? { exitAtOpen: true } : {}),
        pnl: d.pnl,
        active: false,
      });
  }
  if (book.active) {
    const { start, p, partial } = book.active;
    fills(start, p, true, partial);
  }
  return points.sort(chronological);
}

function inferredStep(points: TradePoint[]): Interval {
  // The coarsest compatible interval avoids overstating space between markers.
  for (let i = intervals.length - 1; i >= 0; i--) {
    const [step] = intervals[i];
    if (points.every((p) => bucket(markerTime(p), step) === p.bar)) return step;
  }
  return 60;
}

export function tradeFlags(
  points: TradePoint[],
  selected: number | null,
  spacing: number,
  step: Interval = inferredStep(points),
): TradeFlag[] {
  type Group = Partial<Record<TradePoint["kind"], TradeFlag>>;
  const byBar = new Map<number, Group>();
  const rank = (p: TradePoint) => (p.start === selected ? 2 : p.active ? 1 : 0);
  const priority = (a: TradePoint, b: TradePoint) =>
    rank(b) - rank(a) || b.at - a.at || b.start - a.start;
  for (const point of points) {
    const group: Group = byBar.get(point.bar) ?? {};
    const prev = group[point.kind];
    if (prev && priority(prev, point) <= 0) prev.count++;
    else {
      group[point.kind] = {
        ...point,
        count: (prev?.count ?? 0) + 1,
        highlight: rank(point) > 0,
        position: point.side === "short" ? "aboveBar" : "belowBar",
        label: "",
      };
    }
    byBar.set(point.bar, group);
  }
  const flags: TradeFlag[] = [];
  for (const { entry, partial, exit } of byBar.values()) {
    if (entry) flags.push(entry);
    if (exit) {
      exit.position =
        (entry?.side ?? exit.side) === "short" ? "belowBar" : "aboveBar";
      flags.push(exit);
    }
    if (partial) {
      // Use the free lane on a condensed candle. If both lanes are occupied,
      // keep the small reduction dot with the exit instead of adding a label.
      partial.position =
        !entry && exit
          ? exit.position === "aboveBar"
            ? "belowBar"
            : "aboveBar"
          : (entry?.side ?? partial.side) === "short"
            ? "belowBar"
            : "aboveBar";
      flags.push(partial);
    }
  }
  // Reserve each side independently, so both ends of a one-candle trade fit.
  const taken: Record<TradeFlag["position"], TradeFlag[]> = {
    aboveBar: [],
    belowBar: [],
  };
  const px = Number.isFinite(spacing) ? Math.max(0, spacing) : 0;
  for (const flag of flags.sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Number(a.kind === "partial") - Number(b.kind === "partial") ||
      priority(a, b),
  )) {
    if (!flag.highlight && flag.count === 1) continue;
    const lane = taken[flag.position];
    const gap = flag.highlight ? 64 : 40;
    if (
      lane.some(
        (other) =>
          (Math.abs(flag.bar - other.bar) / step) * px <
          (other.highlight ? 64 : gap),
      )
    )
      continue;
    flag.label = !flag.highlight
      ? flag.count + "건"
      : flag.kind !== "entry"
        ? flag.reason
        : (flag.side === "long" ? "롱 " : "숏 ") + flag.leverage + "×";
    lane.push(flag);
  }
  return flags.sort(chronological);
}
