"use client";
import { useRef, type PointerEvent } from "react";
import { Minus, Plus } from "lucide-react";
import {
  leverageTicks,
  leverageAt,
  leveragePercent,
  nearestBound,
  moveBound,
  type Bound,
} from "../lib/leverageRange";

type Props = {
  min: number;
  max: number;
  disabled: boolean;
  onChange: (min: number, max: number) => void;
};
const percent = (value: number) => leveragePercent(value) + "%";
const labels = { min: "최소", max: "최대" } as const;
const bounds = ["min", "max"] as const;

export function LeverageRange({ min, max, disabled, onChange }: Props) {
  const rail = useRef<HTMLDivElement>(null);
  const low = useRef<HTMLInputElement>(null),
    high = useRef<HTMLInputElement>(null);
  const drag = useRef<{ id: number; bound: Bound | null } | null>(null);
  const values = { min, max };
  const limits = { min: [1, max], max: [min, 20] };

  function setValue(bound: Bound, raw: number) {
    if (disabled) return;
    const [a, b] = moveBound(min, max, bound, raw);
    if (a !== min || b !== max) onChange(a, b);
  }
  function focus(bound: Bound) {
    (bound === "min" ? low : high).current?.focus({ preventScroll: true });
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = rail.current!.getBoundingClientRect();
    return leverageAt((e.clientX - rect.left) / rect.width);
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const raw = point(e);
    // When the two handles coincide, the first movement picks the handle.
    if (min === max && Math.round(raw) === min) {
      drag.current = { id: e.pointerId, bound: null };
      return;
    }
    const bound = nearestBound(min, max, raw);
    drag.current = { id: e.pointerId, bound };
    focus(bound);
    setValue(bound, raw);
  }
  function slide(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (disabled || !current || current.id !== e.pointerId) return;
    const raw = point(e);
    if (!current.bound) {
      if (Math.round(raw) === min) return;
      current.bound = nearestBound(min, max, raw);
      focus(current.bound);
    }
    setValue(current.bound, raw);
  }
  const release = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  return (
    <div
      className="leverageRange"
      role="group"
      aria-label="AI 자동 레버리지 범위"
    >
      <div className="leverageEnds">
        {bounds.map((k) => (
          <div key={k} className="leverageEnd">
            <span>{labels[k]}</span>
            <div className="leverageStep">
              <button
                type="button"
                aria-label={labels[k] + " 레버리지 1배 낮추기"}
                disabled={values[k] === limits[k][0]}
                onClick={() => setValue(k, values[k] - 1)}
              >
                <Minus size={14} />
              </button>
              <strong>{values[k]}배</strong>
              <button
                type="button"
                aria-label={labels[k] + " 레버리지 1배 높이기"}
                disabled={values[k] === limits[k][1]}
                onClick={() => setValue(k, values[k] + 1)}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div
        className="leverageTrack"
        onPointerDown={begin}
        onPointerMove={slide}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <div ref={rail} className="leverageRail">
          <div
            className="leverageSpan"
            style={{
              left: percent(min),
              right: 100 - leveragePercent(max) + "%",
            }}
          />
          {leverageTicks.map((n) => (
            <i
              key={n}
              className={n >= min && n <= max ? "inBand" : ""}
              style={{ left: percent(n) }}
            />
          ))}
          {bounds.map((k) => (
            <span
              key={k}
              className="leverageGrip"
              style={{ left: percent(values[k]) }}
            >
              <input
                ref={k === "min" ? low : high}
                type="range"
                aria-label={labels[k] + " 레버리지"}
                aria-valuetext={values[k] + "배"}
                step={1}
                min={limits[k][0]}
                max={limits[k][1]}
                value={values[k]}
                onChange={(e) => setValue(k, e.target.valueAsNumber)}
              />
            </span>
          ))}
        </div>
      </div>
      <div
        className="leverageScale"
        role="group"
        aria-label="가까운 배율 손잡이 이동"
      >
        {leverageTicks.map((at) => (
          <button
            key={at}
            type="button"
            tabIndex={-1}
            aria-label={at + "배"}
            className={
              at === min || at === max
                ? "end"
                : at > min && at < max
                  ? "inside"
                  : ""
            }
            style={{ left: percent(at) }}
            onClick={() => {
              const handle = nearestBound(min, max, at);
              focus(handle);
              setValue(handle, at);
            }}
          >
            {at}
          </button>
        ))}
      </div>
    </div>
  );
}
