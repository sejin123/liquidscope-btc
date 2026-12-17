"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type {
  UTCTimestamp,
  ISeriesApi,
  Time,
  IPriceLine,
  AutoscaleInfoProvider,
  SeriesMarker,
  MouseEventParams,
} from "lightweight-charts";
import { tradeFlags, type TradePoint } from "../lib/tradeMarks";
import type { Levels } from "../lib/scenarios";
import type { Bar, Interval } from "../lib/candles";
import type { Hour } from "../lib/market";
import { average, kstTime } from "../lib/candles";
import { compact, labeledSpikes } from "../lib/analysis";
import { dominance, type SpikeState } from "./SpikeRail";

type API = typeof import("lightweight-charts");
export type PlotNav = {
  zoom: (scale: number) => void;
  reset: () => void;
  seek: (t: number) => void;
  pan: (dir: number) => void;
};
type Props = {
  fitLevels: boolean;
  spikes?: SpikeState;
  tradeChart?: boolean;
  trades?: {
    events: TradePoint[];
    selected: number | null;
    select: (start: number | null) => void;
  };
  locate?: { bar: number } | null;
  levels:
    | (Pick<Levels, "entry" | "stop" | "profit"> & {
        liquidation?: number | null;
        exit?: number;
      })
    | null;
  bars: Bar[];
  step: Interval;
  rate: number | null;
  rows: Map<number, Hour>;
  liquidations: boolean;
  line: boolean;
  ma20: boolean;
  ma60: boolean;
  focus: number | null;
  onCursor: (t: number | null) => void;
  nav: RefObject<PlotNav | null>;
};
const shift = 9 * 3600;
const stamp = (t: number) => (t + shift) as UTCTimestamp;
function createPlot(L: API, el: HTMLDivElement, onCursor: Props["onCursor"]) {
  const chart = L.createChart(el, {
    autoSize: true,
    layout: {
      background: { type: L.ColorType.Solid, color: "transparent" },
      fontFamily: "Pretendard, sans-serif",
      fontSize: 12,
      attributionLogo: true,
    },
    rightPriceScale: {
      entireTextOnly: true,
      borderVisible: false,
      scaleMargins: { top: 0.09, bottom: 0.08 },
    },
    timeScale: {
      borderVisible: false,
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 5,
      barSpacing: 10,
      minBarSpacing: 2,
      fixLeftEdge: true,
      shiftVisibleRangeOnNewBar: true,
    },
    localization: {
      locale: "ko-KR",
      timeFormatter: (time: Time) => kstTime(Number(time) - shift).slice(0, 16),
    },
    crosshair: {
      mode: L.CrosshairMode.Normal,
      vertLine: { width: 1 },
      horzLine: { width: 1 },
    },
    handleScroll: {
      vertTouchDrag: false,
      horzTouchDrag: true,
      mouseWheel: true,
      pressedMouseMove: true,
    },
    handleScale: {
      pinch: true,
      mouseWheel: true,
      axisPressedMouseMove: true,
      axisDoubleClickReset: true,
    },
  });
  let bounds: number[] = [];
  let disposed = false;
  const includeLevels: AutoscaleInfoProvider = (base) => {
    const info = base();
    if (!info?.priceRange || !bounds.length) return info;
    return {
      ...info,
      priceRange: {
        minValue: Math.min(info.priceRange.minValue, ...bounds),
        maxValue: Math.max(info.priceRange.maxValue, ...bounds),
      },
    };
  };
  const candles = chart.addSeries(L.CandlestickSeries, {
    autoscaleInfoProvider: includeLevels,
    borderVisible: false,
    priceLineStyle: L.LineStyle.Dashed,
  });
  const line = chart.addSeries(L.LineSeries, {
    visible: false,
    lineWidth: 2,
    autoscaleInfoProvider: includeLevels,
  });
  let marksFor: typeof candles | typeof line = candles;
  let drawn: IPriceLine[] = [];
  const maA = chart.addSeries(L.LineSeries, {
    priceLineVisible: false,
    lastValueVisible: false,
    lineWidth: 2,
    crosshairMarkerVisible: false,
  });
  const maB = chart.addSeries(L.LineSeries, {
    priceLineVisible: false,
    lastValueVisible: false,
    lineWidth: 2,
    crosshairMarkerVisible: false,
  });
  const hist = chart.addSeries(
    L.HistogramSeries,
    {
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: { type: "volume" },
    },
    1,
  );
  const shorts = chart.addSeries(
    L.HistogramSeries,
    { priceLineVisible: false, lastValueVisible: false },
    1,
  );
  chart.panes()[0].setStretchFactor(4);
  chart.panes()[1].setStretchFactor(1.12);
  hist.priceScale().applyOptions({ scaleMargins: { top: 0.18, bottom: 0.05 } });
  const candleFlag = L.createSeriesMarkers(candles, []);
  const lineFlag = L.createSeriesMarkers(line, []);
  const fills = L.createSeriesMarkers(candles, [], {
    autoScale: false,
    zOrder: "top",
  });
  const ts = chart.timeScale();
  let current: Props | null = null;
  let up = "",
    down = "",
    gold = "",
    amber = "",
    violet = "",
    palette = 0,
    priorPalette = -1;
  function colors() {
    const c = getComputedStyle(el);
    const ink = (key: string) => c.getPropertyValue("--" + key).trim();
    up = ink("green");
    down = ink("red");
    gold = ink("btc");
    amber = ink("gold");
    violet = ink("purple");
    palette++;
    const grid = ink("line"),
      cross = ink("muted");
    chart.applyOptions({
      layout: {
        textColor: ink("muted"),
        panes: { separatorColor: grid, separatorHoverColor: ink("hover") },
      },
      grid: {
        vertLines: { color: grid + "9c" },
        horzLines: { color: grid + "ba" },
      },
      crosshair: {
        vertLine: { color: cross, labelBackgroundColor: "#555d77" },
        horzLine: { color: cross, labelBackgroundColor: "#555d77" },
      },
    });
    candles.applyOptions({
      upColor: up,
      downColor: down,
      wickUpColor: up,
      wickDownColor: down,
    });
    line.applyOptions({
      color:
        document.documentElement.dataset.theme === "light"
          ? "#1275b7"
          : "#56c8ff",
    });
    maA.applyOptions({ color: gold });
    maB.applyOptions({ color: ink("purple") });
    if (current) render(current);
  }
  colors();
  const theme = new MutationObserver(colors);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  function pointed(e: MouseEventParams<Time>) {
    const id = e.hoveredInfo?.objectId;
    if (typeof id === "string" && id.startsWith("surge:"))
      return Number(id.slice(6));
    return e.time !== undefined ? Number(e.time) - shift : null;
  }
  const hover = (e: MouseEventParams<Time>) => onCursor(pointed(e));
  const click = (e: MouseEventParams<Time>) => {
    const time = pointed(e);
    const id = e.hoveredInfo?.objectId;
    const layer = current?.trades;
    if (layer && typeof id === "string" && id.startsWith("fill:")) {
      const start = Number(id.split(":")[1]);
      if (layer.events.some((v) => v.start === start)) {
        layer.select(start);
        return;
      }
    }
    if (
      layer &&
      time !== null &&
      !(typeof id === "string" && id.startsWith("surge:"))
    ) {
      const hits = layer.events.filter((v) => v.bar === time);
      if (hits.length) {
        const starts = Array.from(new Set(hits.map((v) => v.start))).reverse();
        const prev =
          layer.selected !== null ? starts.indexOf(layer.selected) : -1;
        layer.select(starts[(prev + 1) % starts.length]);
        return;
      }
    }
    current?.spikes?.click(time);
  };
  chart.subscribeCrosshairMove(hover);
  chart.subscribeClick(click);
  let lastFlags = "",
    frame = 0;
  function paintFlags() {
    if (disposed || !current) return;
    const { focus, spikes, line: linear, bars } = current;
    const events = spikes?.markers ?? [];
    const visible = events.filter((e) => {
      const x = ts.timeToCoordinate(stamp(e.bar));
      return x !== null && x >= 34 && x <= ts.width() - 34;
    });
    const labels = labeledSpikes(
      visible,
      ts.options().barSpacing,
      spikes?.selected?.at ?? null,
    );
    const marks: SeriesMarker<Time>[] = events.map((e) => ({
      id: "surge:" + e.bar,
      time: stamp(e.bar),
      position: e.side === "long" ? "belowBar" : "aboveBar",
      shape: spikes?.selected?.at === e.at ? "square" : "circle",
      size: e.ratio >= 10 ? 1.35 : e.ratio >= 5 ? 1.1 : 0.88,
      color: e.side === "long" ? up : e.side === "short" ? down : gold,
      text: labels.has(e.at)
        ? dominance(e.side) + " " + e.ratio.toFixed(1) + "×"
        : undefined,
    }));
    if (focus !== null && bars.some((b) => b.time === focus))
      marks.push({
        time: stamp(focus),
        position: "belowBar",
        shape: "circle",
        color: gold,
      });
    marks.sort((a, b) => Number(a.time) - Number(b.time));
    const orders: SeriesMarker<Time>[] = current.trades
      ? tradeFlags(
          current.trades.events,
          current.trades.selected,
          ts.options().barSpacing,
          current.step,
        ).map((v) => ({
          id: "fill:" + v.start + ":" + v.kind,
          time: stamp(v.bar),
          position: v.position,
          color:
            v.kind === "partial"
              ? amber
              : v.kind === "exit"
                ? violet
                : v.side === "long"
                  ? up
                  : down,
          shape:
            v.kind === "partial"
              ? "circle"
              : v.kind === "exit"
                ? "square"
                : v.side === "long"
                  ? "arrowUp"
                  : "arrowDown",
          size:
            v.kind === "partial"
              ? v.highlight
                ? 1
                : 0.78
              : v.highlight
                ? 1.28
                : 0.9,
          text: v.label || undefined,
        }))
      : [];
    const key = JSON.stringify([linear, marks, orders]);
    if (lastFlags === key) return;
    lastFlags = key;
    // Markers in one plugin stack vertically. Merge only exact overlaps with a liquidation.
    const occupied = new Set(marks.map((m) => m.time + ":" + m.position));
    const separate = orders.filter((order) => {
      if (!occupied.has(order.time + ":" + order.position)) return true;
      marks.push(order);
      return false;
    });
    if (separate.length !== orders.length)
      marks.sort((a, b) => Number(a.time) - Number(b.time));
    fills.setMarkers(separate);
    candleFlag.setMarkers(linear ? [] : marks);
    lineFlag.setMarkers(linear ? marks : []);
  }
  function scheduleFlags() {
    if (!frame && !disposed)
      frame = requestAnimationFrame(() => {
        frame = 0;
        paintFlags();
      });
  }
  ts.subscribeVisibleLogicalRangeChange(scheduleFlags);
  ts.subscribeSizeChange(scheduleFlags);
  function jump(t?: number) {
    if (!current?.bars.length) return;
    const n = current.bars.length,
      count = Math.min(
        n,
        Math.max(
          26,
          Math.min(
            120,
            Math.floor(el.clientWidth / (el.clientWidth < 600 ? 9 : 11)),
          ),
        ),
      );
    const index =
      t === undefined ? -1 : current.bars.findIndex((b) => b.time === t);
    const edge = n + (current.tradeChart ? 6 : 3);
    const to =
      index < 0
        ? edge
        : Math.min(edge, Math.max(count - 1, index + Math.floor(count * 0.52)));
    candles.priceScale().applyOptions({ autoScale: true });
    ts.setVisibleLogicalRange({ from: to - count, to });
    chart.clearCrosshairPosition();
    onCursor(null);
  }
  function zoom(scale: number) {
    const r = ts.getVisibleLogicalRange();
    if (!r || !current) return;
    const size = Math.max(
      7,
      Math.min(current.bars.length + 4, (r.to - r.from) * scale),
    );
    const right =
      r.to > current.bars.length - 2
        ? current.bars.length + 3
        : Math.min(
            current.bars.length + 3,
            Math.max(size - 1, (r.from + r.to + size) / 2),
          );
    ts.setVisibleLogicalRange({ from: right - size, to: right });
  }
  const nav: PlotNav = {
    zoom,
    reset: () => jump(),
    seek: jump,
    pan: (dir) => {
      const r = ts.getVisibleLogicalRange();
      if (!r || !current) return;
      const w = r.to - r.from;
      const end = Math.max(
        w - 1,
        Math.min(current.bars.length + 3, r.to + dir * w * 0.6),
      );
      ts.setVisibleLogicalRange({ from: end - w, to: end });
    },
  };
  function render(next: Props) {
    if (disposed) return;
    const {
      bars,
      step,
      rate,
      rows,
      line: linear,
      liquidations: liq,
      focus,
    } = next;
    if (!bars.length) return;
    const prev = current;
    current = next;
    const factor = rate ?? 1;
    const prevLen = prev?.bars.length || 0;
    const fresh = !prev || step !== prev.step;
    if (!prev && next.tradeChart) {
      chart.applyOptions({
        rightPriceScale: { scaleMargins: { top: 0.13, bottom: 0.13 } },
      });
    }
    if (
      fresh ||
      prev?.fitLevels !== next.fitLevels ||
      prev?.levels !== next.levels ||
      prev?.rate !== rate ||
      prev?.line !== linear ||
      priorPalette !== palette
    ) {
      drawn.forEach((mark) => marksFor.removePriceLine(mark));
      marksFor = linear ? line : candles;
      const levels = next.levels;
      const levelsToDraw = levels
        ? [
            { title: "진입", value: levels.entry, color: gold },
            { title: "익절", value: levels.profit, color: up },
            { title: "손절", value: levels.stop, color: down },
            ...(levels.exit &&
            levels.exit !== levels.stop &&
            levels.exit !== levels.profit
              ? [{ title: "종료", value: levels.exit, color: "#9773ed" }]
              : []),
            ...(levels.liquidation
              ? [{ title: "청산", value: levels.liquidation, color: "#9773ed" }]
              : []),
          ]
        : [];
      // Guides can be far from the market. Draw them independently of the
      // price range unless the user is explicitly fitting the whole plan.
      bounds = next.fitLevels
        ? levelsToDraw.map(({ value }) => value * factor)
        : [];
      drawn = levelsToDraw.map(({ title, value, color }) =>
        marksFor.createPriceLine({
          price: value * factor,
          color,
          lineWidth: 2,
          lineStyle: L.LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        }),
      );
      // Quote refreshes also create new level objects. Do not undo a manual
      // price-axis zoom on every update.
      const fitting = next.fitLevels && !!levels;
      const wasFitting = !!prev?.fitLevels && !!prev.levels;
      if (fitting !== wasFitting) marksFor.priceScale().setAutoScale(true);
    }
    const older = prev && !fresh && bars[0].time < prev.bars[0].time;
    // setData can replace a rolling window (same size, different timestamps).
    // Follow its edge only while the last candle is actually in view.
    const range =
      !fresh && prev && bars.at(-1)!.time > prev.bars.at(-1)!.time
        ? ts.getVisibleLogicalRange()
        : null;
    const live =
      prev &&
      !fresh &&
      priorPalette === palette &&
      prev.rate === rate &&
      prev.rows === rows &&
      prev.liquidations === liq &&
      prevLen === bars.length &&
      prev.bars[0].time === bars[0].time &&
      prev.bars.at(-1)!.time === bars.at(-1)!.time &&
      prev.bars.at(-2) === bars.at(-2);
    priorPalette = palette;
    const changed =
      !prev ||
      prev.rate !== rate ||
      fresh ||
      prev.line !== linear ||
      prev.liquidations !== liq ||
      prev.ma20 !== next.ma20 ||
      prev.ma60 !== next.ma60;
    if (changed) {
      const format = {
        type: "custom" as const,
        minMove: rate ? 1 : 0.01,
        formatter: (v: number) =>
          v.toLocaleString("en-US", {
            minimumFractionDigits: rate ? 0 : 2,
            maximumFractionDigits: rate ? 0 : 2,
          }),
      };
      chart.applyOptions({
        timeScale: { timeVisible: step < 86400 },
        localization: {
          timeFormatter: (time: Time) =>
            kstTime(Number(time) - shift).slice(0, step < 86400 ? 10 + 6 : 10),
        },
      });
      candles.applyOptions({ visible: !linear, priceFormat: format });
      line.applyOptions({ visible: linear, priceFormat: format });
      maA.applyOptions({ visible: next.ma20, priceFormat: format });
      maB.applyOptions({ visible: next.ma60, priceFormat: format });
      const amount = {
        type: "custom" as const,
        minMove: 1,
        formatter: (v: number) =>
          (v < 0 ? "−" : "") + compact(Math.abs(v) / factor, rate),
      };
      hist.applyOptions({
        priceFormat: liq ? amount : { type: "volume", precision: 2 },
      });
      shorts.applyOptions({ visible: liq, priceFormat: amount });
    }
    const price = (b: Bar) => ({
      time: stamp(b.time),
      open: b.open * factor,
      high: b.high * factor,
      low: b.low * factor,
      close: b.close * factor,
    });
    const close = (b: Bar) => ({
      time: stamp(b.time),
      value: b.close * factor,
    });
    const volume = (b: Bar) =>
      b.volume === null
        ? { time: stamp(b.time) }
        : {
            time: stamp(b.time),
            value: b.volume,
            color: (b.open <= b.close ? up : down) + "96",
          };
    const last = bars.at(-1)!;
    if (live) {
      candles.update(price(last));
      line.update(close(last));
      if (!liq) hist.update(volume(last));
    } else {
      candles.setData(bars.map(price));
      line.setData(bars.map(close));
      if (liq) {
        const data = (side: "longUsd" | "shortUsd") =>
          bars.map((b) => {
            const row = rows.get(b.time * 1000);
            return row
              ? {
                  time: stamp(b.time),
                  value: row[side] * factor * (side === "longUsd" ? 1 : -1),
                  color: side === "longUsd" ? up : down,
                }
              : { time: stamp(b.time) };
          });
        hist.setData(data("longUsd"));
        shorts.setData(data("shortUsd"));
      } else {
        shorts.setData([]);
        hist.setData(bars.map(volume));
      }
    }
    function drawMA(series: ISeriesApi<"Line">, period: number) {
      const av = average(bars, period, step);
      const point = (v: number | null, i: number) =>
        v === null
          ? { time: stamp(bars[i].time) }
          : { time: stamp(bars[i].time), value: v * factor };
      if (live) series.update(point(av.at(-1)!, bars.length - 1));
      else series.setData(av.map(point));
    }
    drawMA(maA, 20);
    drawMA(maB, 60);
    paintFlags();
    if (fresh || (prev?.focus !== focus && focus !== null))
      jump(focus ?? undefined);
    else if (range && range.to >= prevLen - 1 && range.from <= prevLen - 1) {
      const delta = bars.length - prevLen;
      ts.setVisibleLogicalRange({
        from: range.from + delta,
        to: range.to + delta,
      });
    } else if (older) jump(next.tradeChart ? undefined : prev!.bars[0].time);
  }
  return {
    nav,
    render,
    remove() {
      disposed = true;
      theme.disconnect();
      if (frame) cancelAnimationFrame(frame);
      ts.unsubscribeVisibleLogicalRangeChange(scheduleFlags);
      ts.unsubscribeSizeChange(scheduleFlags);
      chart.unsubscribeClick(click);
      chart.unsubscribeCrosshairMove(hover);
      fills.detach();
      candleFlag.detach();
      lineFlag.detach();
      chart.remove();
    },
  };
}

export function CandlePlot(props: Props) {
  const div = useRef<HTMLDivElement>(null);
  const [plot, setPlot] = useState<ReturnType<typeof createPlot> | null>(null);
  const [failed, setFailed] = useState(false);
  const { nav, onCursor } = props;
  useEffect(() => {
    let alive = true,
      instance: ReturnType<typeof createPlot> | undefined;
    import("lightweight-charts")
      .then((L) => {
        if (!alive || !div.current) return;
        instance = createPlot(L, div.current, onCursor);
        nav.current = instance.nav;
        setPlot(instance);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      nav.current = null;
      instance?.remove();
    };
  }, [nav, onCursor]);
  useEffect(() => {
    plot?.render(props);
  }, [
    plot,
    props.bars,
    props.step,
    props.rows,
    props.rate,
    props.ma20,
    props.ma60,
    props.liquidations,
    props.line,
    props.focus,
    props.levels,
    props.fitLevels,
    props.spikes?.markers,
    props.trades,
    props.tradeChart,
    props.spikes?.selected,
  ]);
  useEffect(() => {
    if (props.locate) plot?.nav.seek(props.locate.bar);
  }, [plot, props.locate]);
  return (
    <div
      className="priceCanvas"
      aria-label="비트코인 가격 차트"
      role="region"
      ref={div}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          nav.current?.pan(e.key === "ArrowLeft" ? -1 : 1);
        }
        if (e.key === "+" || e.key === "=") nav.current?.zoom(0.75);
        if (e.key === "-") nav.current?.zoom(1.35);
        if (e.key === "End") nav.current?.reset();
      }}
    >
      {failed && (
        <p className="chartProblem">
          차트 모듈을 불러올 수 없습니다. 페이지를 새로고침해 주세요.
        </p>
      )}
    </div>
  );
}
