/**
 * Fixed-point / Decimal Arithmetic & Formatting (exact mirror of backend/app/decimal_utils.py).
 * Avoids IEEE-754 floating-point drift in money, fees, P&L, position sizing & consistency checks.
 */

export function toFinite(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/** Exact half-up rounding to N decimal places. */
export function roundDec(val: number, places = 2): number {
  const v = toFinite(val, 0);
  const f = 10 ** Math.max(0, places);
  const scaled = v * f;
  // Guard against binary representation noise like 1.005 * 100 = 100.49999999999999
  const sign = scaled >= 0 ? 1 : -1;
  return (sign * Math.floor(Math.abs(scaled) + 0.5 + 1e-10)) / f;
}

export const addD = (a: number, b: number, places = 8) => roundDec(toFinite(a) + toFinite(b), places);
export const subD = (a: number, b: number, places = 8) => roundDec(toFinite(a) - toFinite(b), places);
export const mulD = (a: number, b: number, places = 8) => roundDec(toFinite(a) * toFinite(b), places);
export const divD = (a: number, b: number, places = 8) => {
  const denom = toFinite(b);
  return denom === 0 ? 0 : roundDec(toFinite(a) / denom, places);
};

export interface SpotPnlResult {
  qty: number;
  grossValueUsd: number;
  feeSlippageUsd: number;
  netValueUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
}

/** Unified Spot P&L calculation (exact mirror of backend/app/decimal_utils.py:calc_spot_pnl). */
export function calcSpotPnl(
  amountUsd: number,
  entryPrice: number,
  currentPrice: number,
  feeRtPct = 0.2,
  slippageRtPct = 0.1,
): SpotPnlResult {
  const amt = toFinite(amountUsd);
  const ep = toFinite(entryPrice);
  const cp = toFinite(currentPrice);
  if (amt <= 0 || ep <= 0 || cp <= 0) {
    return { qty: 0, grossValueUsd: 0, feeSlippageUsd: 0, netValueUsd: 0, netPnlUsd: 0, netPnlPct: 0 };
  }
  const qtyRaw = amt / ep;
  const grossRaw = qtyRaw * cp;
  const feeSlipRaw = amt * ((toFinite(feeRtPct) + toFinite(slippageRtPct)) / 100);
  const netValRaw = grossRaw - feeSlipRaw;
  const netPnlRaw = netValRaw - amt;
  const netPctRaw = (netPnlRaw / amt) * 100;
  return {
    qty: roundDec(qtyRaw, 8),
    grossValueUsd: roundDec(grossRaw, 2),
    feeSlippageUsd: roundDec(feeSlipRaw, 4),
    netValueUsd: roundDec(netValRaw, 2),
    netPnlUsd: roundDec(netPnlRaw, 2),
    netPnlPct: roundDec(netPctRaw, 2),
  };
}

/** Canonical UTC ISO string and local user-friendly time string. */
export function fmtUtcLocal(unixSec: number | null | undefined): { utc: string; local: string } {
  if (!unixSec || !Number.isFinite(unixSec)) return { utc: '—', local: '—' };
  const d = new Date(unixSec * 1000);
  return {
    utc: d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    local: d.toLocaleString(undefined, { hour12: true }),
  };
}
