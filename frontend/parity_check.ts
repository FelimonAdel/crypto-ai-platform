import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeIndicators } from './src/edge/indicators.ts';
import { computeQuantBundle } from './src/edge/quant.ts';
import { solveOrDecision } from './src/edge/optimizer.ts';

const fixturePath = path.resolve('../backend/scripts/parity_fixture.json');
const fx = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));

const ind = computeIndicators(fx.bars);
const last = ind[ind.length - 1];
const qTs = computeQuantBundle(ind);

const diff = (a: number, b: number) => Math.abs(a - b);
const report: Record<string, { py: number | string | boolean; ts: number | string | boolean; absDiff: number | null; ok: boolean }> = {};

for (const k of ['ema20', 'ema50', 'bb_mid', 'bb_upper', 'bb_lower', 'rsi', 'macd', 'stoch_k', 'stoch_d'] as const) {
  const pyV = fx.py_ind[k];
  const tsV = Number((last as unknown as Record<string, number>)[k].toFixed(6));
  const d = Number(diff(pyV, tsV).toFixed(6));
  report[k] = { py: pyV, ts: tsV, absDiff: d, ok: d <= 0.1 }; // RSI/MACD tiny ewm seed diff documented
}

const quantPairs: [string, unknown, unknown][] = [
  ['ichimoku_pos', fx.py_quant.ichimoku_pos, qTs.ichimoku.position],
  ['vp_position', fx.py_quant.vp_position, qTs.volumeProfile.position],
  ['vp_poc', fx.py_quant.vp_poc, Number((qTs.volumeProfile.poc ?? 0).toFixed(6))],
  ['avwap', fx.py_quant.avwap, Number((qTs.anchoredVwap.vwap ?? 0).toFixed(6))],
  ['cvd_bias', fx.py_quant.cvd_bias, qTs.cvd.bias],
  ['structure', fx.py_quant.structure, qTs.structure.state],
  ['vol_regime', fx.py_quant.vol_regime, qTs.volRegime.code],
  ['vwm', fx.py_quant.vwm, qTs.vwm],
  ['trap_blocked', fx.py_quant.trap_blocked, qTs.trapGuard.blocked],
];

for (const [k, pyV, tsV] of quantPairs) {
  if (typeof pyV === 'number' && typeof tsV === 'number') {
    const d = Number(diff(pyV, tsV).toFixed(6));
    report[k] = { py: pyV, ts: tsV, absDiff: d, ok: d <= Math.max(0.05, Math.abs(pyV) * 0.002) };
  } else {
    report[k] = { py: pyV as string | boolean, ts: tsV as string | boolean, absDiff: null, ok: pyV === tsV };
  }
}

// Check OR v4 parity on exact identical inputs
const bull = ['quant_ai', 'smc', 'whales', 'trend', 'momentum'].map((id) => ({
  id, name: id, role: id, verdict: 'BUY' as const, score: 55.0, summary: id, points: [],
}));
const orTs = solveOrDecision(
  'SOL',
  bull,
  { score: 35, verdict: 'BUY', summary: 'ok', scope: 'coin', headlines: [] },
  {
    liveStats: { evaluated: 150, ml_hit_rate: 0.54, tech_hit_rate: 0.52, combined_hit_rate: 0.53 },
    entryPrice: 100, stopLoss: 97.5, tp1: 104.5, tp2: 106.5, riskReward: 1.8,
    whaleAvailable: true, probUp: 0.58, marketRegime: 'UP_TREND',
    orderBook: { available: true, imbalance: 0.62, sellWall: false, spreadPct: 0.05 },
    analystsInfo: { score: 30, verdict: 'BUY', summary: 'ok', scope: 'coin' },
    quoteVolume: 50_000_000, atrPct: 1.2,
    quant: {
      ichimoku: { available: true, position: 'ABOVE_CLOUD' },
      volumeProfile: { available: true, position: 'ABOVE_VA', poc: 99 },
      anchoredVwap: { available: true, above: true },
      cvd: { available: true, bias: 'BUY_PRESSURE' },
      structure: { available: true, state: 'BULLISH_HH_HL' },
      volRegime: { code: 'NORMAL', atrPct: 1.2, percentile: 50 },
      vwm: 0,
      trapGuard: { overextended: false, fakeBreakout: false, pumpDump: false, blocked: false, flags: [] },
    },
    dataAgeSec: 60, wsConnected: true, modelMetrics: { brier_score: 0.24, drift_alert: false },
  },
);

for (const k of ['optimal_action', 'net_score', 'signal_quality_score', 'data_quality_score', 'risk_score', 'net_target_pct', 'rr_net'] as const) {
  const pyV = fx.py_or_buy[k];
  const tsV = (orTs as unknown as Record<string, number | string>)[k];
  const d = typeof pyV === 'number' && typeof tsV === 'number' ? Number(diff(pyV, tsV).toFixed(6)) : null;
  report[`or_${k}`] = { py: pyV, ts: tsV, absDiff: d, ok: d === null ? pyV === tsV : d <= 0.1 };
}

console.log(JSON.stringify(report, null, 2));
const failed = Object.entries(report).filter(([, v]) => !v.ok);
if (failed.length) {
  console.error('PARITY FAILURES:', failed);
  process.exit(1);
}
console.log('PY-vs-TS PARITY: ALL CHECKS PASSED!');
assert.equal(orTs.optimal_action, 'BUY');
