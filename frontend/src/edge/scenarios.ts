import type { CoinRow, Kline } from '../types';

export const horizons = [1, 3, 6, 12, 24] as const;
export type Horizon = (typeof horizons)[number];

// A prediction is anchored to its issue price and time. Moving the anchor to
// every new tick would silently renew the forecast and distort its return.
export function projection(coin: CoinRow | undefined, hours: Horizon, now = Date.now() / 1000) {
  const pct = coin?.expected_returns?.[String(hours)] ?? (hours === 24 ? coin?.forecast_24h : null);
  const ts = coin?.analyzed_at;
  const anchor = coin?.referencePrice;
  if (
    !ts ||
    !anchor ||
    !coin?.price ||
    typeof pct !== 'number' ||
    !Number.isFinite(pct) ||
    pct <= -100 ||
    now < ts - 30 ||
    now - ts >= Math.min(7200, hours * 3600)
  )
    return null;
  const price = anchor * (1 + pct / 100);
  return { price, issued: ts, due: ts + hours * 3600, fromNow: (price / coin.price - 1) * 100, pct };
}

export function closedHours(bars: Kline[], now = Date.now() / 1000) {
  const finished = bars.filter((b) => b.time + 3600 <= now);
  let start = finished.length - 1;
  while (start > 0 && finished[start].time - finished[start - 1].time === 3600) start--;
  return finished.slice(Math.max(start, 0));
}

// Historical 10th/50th/90th percentiles over overlapping windows. No fitted
// probabilities and no incomplete candles. This is separate from the ML output.
export function historicalRange(bars: Kline[], hours: Horizon) {
  if (bars.length < hours + 72) return null;
  const values = bars
    .slice(hours)
    .map((b, i) => 100 * (b.close / bars[i].close - 1))
    .sort((a, b) => a - b);
  if (!values.every(Number.isFinite)) return null;
  const q = (p: number) => values[Math.round((values.length - 1) * p)];
  return { low: q(0.1), middle: q(0.5), high: q(0.9), count: values.length };
}
