// The dots, numbers, drag hit testing and handles share one fixed linear scale.
export const leverageTicks = Array.from({ length: 20 }, (_, i) => i + 1);
export const scaleSteps = leverageTicks.length - 1;
export const leveragePercent = (value: number) =>
  (100 * (value - 1)) / scaleSteps;
export const leverageAt = (fraction: number) => 1 + fraction * scaleSteps;

export type Bound = "min" | "max";

export function nearestBound(min: number, max: number, raw: number): Bound {
  return raw <= (min + max) / 2 ? "min" : "max";
}

export function moveBound(
  min: number,
  max: number,
  which: Bound,
  raw: number,
): [number, number] {
  if (!Number.isFinite(raw)) return [min, max];
  const next = Math.round(raw);
  return which === "min"
    ? [Math.min(max, Math.max(1, next)), max]
    : [min, Math.max(min, Math.min(20, next))];
}
