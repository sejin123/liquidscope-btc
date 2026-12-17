// PnL is already net of fees and funding. Never apply leverage to it again.
export function returnLabel(pnl: number, basis: number): string {
  if (!Number.isFinite(pnl) || !Number.isFinite(basis) || basis <= 0)
    return "—";
  const rate = (pnl / basis) * 100;
  if (!Number.isFinite(rate)) return "—";
  if (rate === 0) return "0.00%";
  const sign = rate > 0 ? "+" : "−";
  const abs = Math.abs(rate);
  if (abs < 0.0001)
    return (
      sign + abs.toLocaleString("en-US", { maximumSignificantDigits: 2 }) + "%"
    );
  const digits = abs < 0.005 ? 4 : 2;
  return (
    sign +
    abs.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: digits,
    }) +
    "%"
  );
}

// Use the original quantity for a completed deal, or just the filled slice
// for a partial close. The remaining position's margin is not a valid basis.
export function marginReturn(
  position: { entry: number; leverage: number },
  fill: { qty: number; pnl: number },
) {
  const { entry, leverage } = position;
  if (!(entry > 0 && leverage > 0 && fill.qty > 0)) return "—";
  return returnLabel(fill.pnl, (entry * fill.qty) / leverage);
}
