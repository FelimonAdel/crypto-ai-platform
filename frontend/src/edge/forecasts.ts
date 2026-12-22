/**
 * Multi-horizon statistical forecast & Optimal Solution ranking helper.
 * Derives 5m, 10m, 1h, 1d, and 10d percentage & price projections from each coin's
 * LightGBM expected_returns (1h..24h), blended school score, and confidence — instantly
 * in the browser for all 520 coins with zero backend overhead.
 *
 * NOTE: 5m, 10m, and 10d are damped interpolations/extrapolations of the 1h–24h model.
 */
import type { CoinRow, Signal } from '../types';

export interface HorizonForecast {
  pct: number;
  price: number | null;
}

export interface CoinForecastBundle {
  m5: HorizonForecast;
  m10: HorizonForecast;
  h1: HorizonForecast;
  d1: HorizonForecast;
  d10: HorizonForecast;
  optimalPct: number; // 0..99 strength of the Optimal Solution consensus
  isBest: boolean; // "الأفضل جداً"
  actionGroup: 'BUY' | 'SELL' | 'WAIT';
  label: string;
}

type CoinWithMeta = CoinRow & {
  expected_returns?: Record<string, number | null> | null;
  ml_score?: number | null;
  technical_score?: number | null;
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function actionGroupOf(signal: Signal | null | undefined): 'BUY' | 'SELL' | 'WAIT' {
  if (!signal) return 'WAIT';
  if (signal.includes('BUY')) return 'BUY';
  if (signal.includes('SELL')) return 'SELL';
  return 'WAIT';
}

export function computeCoinForecasts(coin: CoinRow): CoinForecastBundle {
  const c = coin as CoinWithMeta;
  const price = typeof c.price === 'number' && c.price > 0 ? c.price : null;
  const exp = c.expected_returns ?? {};
  const sc = typeof c.score === 'number' ? c.score : 0;
  const conf = typeof c.confidence === 'number' ? c.confidence : 0.35;
  const prob = typeof c.prob_up === 'number' ? c.prob_up : 0.5;
  const vol = typeof c.quote_volume === 'number' ? c.quote_volume : 0;
  const group = actionGroupOf(c.signal);

  // Base 1h & 24h expected returns (%): prefer real LightGBM quantile forecast, fallback to damped score
  const rawH1 =
    typeof exp['1'] === 'number'
      ? exp['1']
      : typeof exp['3'] === 'number'
        ? exp['3'] / Math.sqrt(3)
        : (sc / 100) * 0.9;

  const rawD1 =
    typeof c.forecast_24h === 'number'
      ? c.forecast_24h
      : typeof exp['24'] === 'number'
        ? exp['24']
        : typeof exp['12'] === 'number'
          ? exp['12'] * Math.sqrt(2)
          : (sc / 100) * 4.5;

  // Volatility-aware interpolation (square-root time scaling) for short horizons
  const h1Pct = clamp(rawH1, -12, 12);
  const m10Pct = clamp(h1Pct * Math.sqrt(10 / 60) * 0.85, -4, 4);
  const m5Pct = clamp(h1Pct * Math.sqrt(5 / 60) * 0.78, -2.5, 2.5);
  const d1Pct = clamp(rawD1, -30, 35);

  // Damped 10-day extrapolation anchored on 24h trend + overall school score
  const trendBias = (sc / 100) * 1.4;
  const d10Raw = d1Pct * Math.pow(10, 0.42) + trendBias * 3.0;
  const d10Pct = clamp(d10Raw, -45, 65);

  const mk = (pct: number): HorizonForecast => {
    const r = Number(pct.toFixed(2));
    return {
      pct: r,
      price: price !== null ? price * (1 + r / 100) : null,
    };
  };

  // Optimal Solution strength percentage (0..99): rewards strong consensus, confidence, AI edge & liquidity
  const dir = group === 'BUY' ? 1 : group === 'SELL' ? -1 : 0;
  const scoreEdge = clamp(Math.abs(sc) / 65, 0, 1) * 42;
  const confEdge = clamp(conf, 0, 1) * 28;
  const aiAlign =
    dir !== 0 ? clamp((prob - 0.5) * dir * 200, -10, 18) : clamp((0.5 - Math.abs(prob - 0.5)) * 20, 0, 10);
  const liqEdge = vol > 0 ? clamp(Math.log10(Math.max(vol, 1e5) / 1e5) * 3.2, 0, 11) : 0;

  let optimalPct = scoreEdge + confEdge + aiAlign + liqEdge;
  if (group === 'WAIT') optimalPct = Math.min(optimalPct, 54);
  optimalPct = Number(clamp(optimalPct, 5, 99).toFixed(1));

  const isBest = group !== 'WAIT' && Math.abs(sc) >= 24 && optimalPct >= 62;
  const label = isBest
    ? group === 'BUY'
      ? 'أفضل شراء جداً'
      : 'أفضل بيع جداً'
    : group === 'BUY'
      ? 'شراء'
      : group === 'SELL'
        ? 'بيع'
        : 'انتظار';

  return {
    m5: mk(m5Pct),
    m10: mk(m10Pct),
    h1: mk(h1Pct),
    d1: mk(d1Pct),
    d10: mk(d10Pct),
    optimalPct,
    isBest,
    actionGroup: group,
    label,
  };
}
