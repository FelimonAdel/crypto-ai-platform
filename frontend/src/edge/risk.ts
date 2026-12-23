/**
 * Independent Browser-Side Risk Management Engine (mirror of backend/app/risk_engine.py).
 * Spot only — zero leverage, zero Martingale.
 */
export interface RiskConfig {
  maxRiskPerTradePct: number;
  dailyLossLimitPct: number;
  weeklyLossLimitPct: number;
  maxDrawdownLimitPct: number;
  maxExposurePerAssetPct: number;
  minLiquidityUsd: number;
  maxSpreadPct: number;
  feeRoundTripPct: number;
  slippageRoundTripPct: number;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  maxRiskPerTradePct: 1.0,
  dailyLossLimitPct: 3.0,
  weeklyLossLimitPct: 6.0,
  maxDrawdownLimitPct: 10.0,
  maxExposurePerAssetPct: 25.0,
  minLiquidityUsd: 5_000_000,
  maxSpreadPct: 0.25,
  feeRoundTripPct: 0.2,
  slippageRoundTripPct: 0.1,
};

export interface PositionSizeResult {
  valid: boolean;
  reason?: string;
  notionalUsd?: number;
  qty?: number;
  exposurePct?: number;
  stopDistancePct?: number;
  effectiveRiskPct?: number;
  maxLossUsd?: number;
  feesSlippageUsd?: number;
  cappedByExposure?: boolean;
}

export function computePositionSize(
  equityUsd: number,
  entry: number,
  stopLoss: number,
  cfg: RiskConfig = DEFAULT_RISK_CONFIG,
): PositionSizeResult {
  if (equityUsd <= 0 || entry <= 0 || stopLoss <= 0 || stopLoss >= entry) {
    return { valid: false, reason: 'سعر الوقف لازم يكون أقل من سعر الدخول وكل القيم أكبر من 0' };
  }
  const stopDistPct = ((entry - stopLoss) / entry) * 100;
  const costPct = cfg.feeRoundTripPct + cfg.slippageRoundTripPct;
  const effRiskPct = stopDistPct + costPct;
  const maxRiskUsd = equityUsd * (cfg.maxRiskPerTradePct / 100);
  const rawNotional = maxRiskUsd / Math.max(effRiskPct / 100, 1e-6);
  const maxNotional = equityUsd * (cfg.maxExposurePerAssetPct / 100);
  const notional = Math.min(rawNotional, maxNotional, equityUsd);
  return {
    valid: true,
    notionalUsd: Number(notional.toFixed(2)),
    qty: Number((notional / entry).toFixed(6)),
    exposurePct: Number(((notional / equityUsd) * 100).toFixed(2)),
    stopDistancePct: Number(stopDistPct.toFixed(2)),
    effectiveRiskPct: Number(effRiskPct.toFixed(2)),
    maxLossUsd: Number((notional * (effRiskPct / 100)).toFixed(2)),
    feesSlippageUsd: Number((notional * (costPct / 100)).toFixed(2)),
    cappedByExposure: rawNotional > maxNotional,
  };
}

export interface StressScenario {
  label: string;
  shockPct: number;
  lossUsd: number;
  newEquityUsd: number;
  drawdownPct: number;
}

export function stressTestPortfolio(equityUsd: number, cryptoExposureUsd: number): StressScenario[] {
  const cases = [
    { label: 'تصحيح بيتكوين معتاد (-10%)', drop: 0.1 },
    { label: 'هبوط سوق عنيف (-20%)', drop: 0.2 },
    { label: 'انهيار عملات بديلة (-35%)', drop: 0.35 },
  ];
  return cases.map((c) => {
    const loss = cryptoExposureUsd * c.drop;
    const nextEq = Math.max(0, equityUsd - loss);
    return {
      label: c.label,
      shockPct: -c.drop * 100,
      lossUsd: Number(loss.toFixed(2)),
      newEquityUsd: Number(nextEq.toFixed(2)),
      drawdownPct: equityUsd > 0 ? Number(((loss / equityUsd) * 100).toFixed(2)) : 0,
    };
  });
}

export interface MonteCarloResult {
  runs: number;
  trades: number;
  medianEquity: number;
  p10Equity: number;
  p90Equity: number;
  medianMaxDdPct: number;
  p95MaxDdPct: number;
  probDrawdown20Pct: number;
  probProfitPct: number;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runMonteCarlo(
  equityUsd: number,
  winRatePct: number,
  rewardRisk: number,
  riskPerTradePct = 1.0,
  trades = 50,
  runs = 1000,
  seed = 42,
): MonteCarloResult {
  const rng = mulberry32(seed);
  const wr = Math.max(0.05, Math.min(0.95, winRatePct / 100));
  const rr = Math.max(0.3, Math.min(10, rewardRisk));
  const rFrac = Math.max(0.001, Math.min(0.05, riskPerTradePct / 100));

  const finals: number[] = [];
  const dds: number[] = [];
  let ruin = 0;
  let profitable = 0;

  for (let i = 0; i < runs; i++) {
    let eq = equityUsd;
    let peak = eq;
    let worstDd = 0;
    for (let t = 0; t < trades; t++) {
      eq *= rng() < wr ? 1 + rFrac * rr : 1 - rFrac;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? (peak - eq) / peak : 0;
      if (dd > worstDd) worstDd = dd;
    }
    finals.push(eq);
    dds.push(worstDd * 100);
    if (eq <= equityUsd * 0.8) ruin++;
    if (eq > equityUsd) profitable++;
  }
  finals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);
  const q = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * p)))];

  return {
    runs,
    trades,
    medianEquity: Number(q(finals, 0.5).toFixed(2)),
    p10Equity: Number(q(finals, 0.1).toFixed(2)),
    p90Equity: Number(q(finals, 0.9).toFixed(2)),
    medianMaxDdPct: Number(q(dds, 0.5).toFixed(2)),
    p95MaxDdPct: Number(q(dds, 0.95).toFixed(2)),
    probDrawdown20Pct: Number(((ruin / runs) * 100).toFixed(1)),
    probProfitPct: Number(((profitable / runs) * 100).toFixed(1)),
  };
}
