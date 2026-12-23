/**
 * Phase 2 Quantitative Indicators & Anti-Trap Guards (exact TS mirror of backend/app/quant_indicators.py).
 * Pure causal calculations — zero look-ahead bias.
 */
import type { EnrichedBar } from './indicators';

export interface QuantBundle {
  ichimoku: { available: boolean; position?: 'ABOVE_CLOUD' | 'BELOW_CLOUD' | 'IN_CLOUD'; tkCross?: 'BULL' | 'BEAR' };
  volumeProfile: { available: boolean; poc?: number; val?: number; vah?: number; position?: 'ABOVE_VA' | 'BELOW_VA' | 'INSIDE_VA' };
  anchoredVwap: { available: boolean; vwap?: number; distPct?: number; above?: boolean };
  cvd: { available: boolean; deltaRatio?: number; recentDeltaRatio?: number; bias?: 'BUY_PRESSURE' | 'SELL_PRESSURE' | 'NEUTRAL' };
  structure: { available: boolean; state: 'BULLISH_HH_HL' | 'BEARISH_LH_LL' | 'EXPANDING_CHOP' | 'CONTRACTING_RANGE' | 'UNCLEAR' };
  volRegime: { code: 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME'; atrPct: number | null; percentile: number };
  vwm: number;
  trapGuard: {
    overextended: boolean;
    fakeBreakout: boolean;
    pumpDump: boolean;
    blocked: boolean;
    flags: string[];
  };
}

export function computeIchimoku(bars: EnrichedBar[]): QuantBundle['ichimoku'] {
  if (bars.length < 52) return { available: false };
  const midHL = (endIdx: number, period: number) => {
    let hi = -Infinity, lo = Infinity;
    for (let i = Math.max(0, endIdx - period + 1); i <= endIdx; i++) {
      if (bars[i].high > hi) hi = bars[i].high;
      if (bars[i].low < lo) lo = bars[i].low;
    }
    return (hi + lo) / 2;
  };
  const n = bars.length;
  const tk = midHL(n - 1, 9);
  const kj = midHL(n - 1, 26);
  const cloudIdx = Math.max(51, n - 27);
  const sa = (midHL(cloudIdx, 9) + midHL(cloudIdx, 26)) / 2;
  const sb = midHL(cloudIdx, 52);
  const price = bars[n - 1].close;
  const top = Math.max(sa, sb);
  const bot = Math.min(sa, sb);
  return {
    available: true,
    position: price > top ? 'ABOVE_CLOUD' : price < bot ? 'BELOW_CLOUD' : 'IN_CLOUD',
    tkCross: tk > kj ? 'BULL' : 'BEAR',
  };
}

export function computeVolumeProfile(bars: EnrichedBar[], lookback = 120, bins = 24): QuantBundle['volumeProfile'] {
  const d = bars.slice(-lookback);
  if (d.length < 30) return { available: false };
  let lo = Infinity, hi = -Infinity;
  for (const b of d) {
    if (b.low < lo) lo = b.low;
    if (b.high > hi) hi = b.high;
  }
  if (hi <= lo) return { available: false };
  const step = (hi - lo) / bins;
  const hist = new Array<number>(bins).fill(0);
  let tot = 0;
  for (const b of d) {
    const tp = (b.high + b.low + b.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((tp - lo) / step)));
    hist[idx] += b.volume;
    tot += b.volume;
  }
  if (tot <= 0) return { available: false };
  let pocIdx = 0;
  for (let i = 1; i < bins; i++) if (hist[i] > hist[pocIdx]) pocIdx = i;
  let acc = hist[pocIdx];
  let li = pocIdx, ri = pocIdx;
  while (acc < 0.7 * tot && (li > 0 || ri < bins - 1)) {
    const lv = li > 0 ? hist[li - 1] : -1;
    const rv = ri < bins - 1 ? hist[ri + 1] : -1;
    if (rv >= lv && ri < bins - 1) {
      ri++;
      acc += hist[ri];
    } else if (li > 0) {
      li--;
      acc += hist[li];
    } else break;
  }
  const poc = lo + (pocIdx + 0.5) * step;
  const val = lo + li * step;
  const vah = lo + (ri + 1) * step;
  const price = d[d.length - 1].close;
  return {
    available: true,
    poc,
    val,
    vah,
    position: price > vah ? 'ABOVE_VA' : price < val ? 'BELOW_VA' : 'INSIDE_VA',
  };
}

export function computeAnchoredVwap(bars: EnrichedBar[], lookback = 72): QuantBundle['anchoredVwap'] {
  const d = bars.slice(-lookback);
  if (d.length < 10) return { available: false };
  let anchor = 0;
  for (let i = 1; i < d.length; i++) if (d[i].low < d[anchor].low) anchor = i;
  let pv = 0, vv = 0;
  for (let i = anchor; i < d.length; i++) {
    const tp = (d[i].high + d[i].low + d[i].close) / 3;
    pv += tp * d[i].volume;
    vv += d[i].volume;
  }
  if (vv <= 0) return { available: false };
  const vwap = pv / vv;
  const price = d[d.length - 1].close;
  return {
    available: true,
    vwap,
    distPct: Number((((price - vwap) / vwap) * 100).toFixed(2)),
    above: price >= vwap,
  };
}

export function computeCvdProxy(bars: EnrichedBar[], lookback = 30): QuantBundle['cvd'] {
  const d = bars.slice(-lookback);
  if (d.length < 10) return { available: false };
  let sumDelta = 0, sumVol = 0, recDelta = 0, recVol = 0;
  d.forEach((b, idx) => {
    const rng = b.high - b.low;
    const clv = rng > 0 ? Math.max(-1, Math.min(1, ((b.close - b.low) - (b.high - b.close)) / rng)) : 0;
    const del = clv * b.volume;
    sumDelta += del;
    sumVol += b.volume;
    if (idx >= d.length - 5) {
      recDelta += del;
      recVol += b.volume;
    }
  });
  const ratio = sumVol > 0 ? sumDelta / sumVol : 0;
  const recRatio = recVol > 0 ? recDelta / recVol : 0;
  return {
    available: true,
    deltaRatio: Number(ratio.toFixed(3)),
    recentDeltaRatio: Number(recRatio.toFixed(3)),
    bias: recRatio > 0.12 ? 'BUY_PRESSURE' : recRatio < -0.12 ? 'SELL_PRESSURE' : 'NEUTRAL',
  };
}

export function computeMarketStructure(bars: EnrichedBar[], win = 4): QuantBundle['structure'] {
  if (bars.length < 40) return { available: false, state: 'UNCLEAR' };
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = win; i < bars.length - win; i++) {
    let isHi = true, isLo = true;
    for (let k = i - win; k <= i + win; k++) {
      if (bars[k].high > bars[i].high) isHi = false;
      if (bars[k].low < bars[i].low) isLo = false;
    }
    if (isHi) highs.push(bars[i].high);
    if (isLo) lows.push(bars[i].low);
  }
  if (highs.length < 2 || lows.length < 2) return { available: false, state: 'UNCLEAR' };
  const hh = highs[highs.length - 1] > highs[highs.length - 2];
  const hl = lows[lows.length - 1] > lows[lows.length - 2];
  const lh = highs[highs.length - 1] < highs[highs.length - 2];
  const ll = lows[lows.length - 1] < lows[lows.length - 2];
  const state = hh && hl ? 'BULLISH_HH_HL' : lh && ll ? 'BEARISH_LH_LL' : hh && ll ? 'EXPANDING_CHOP' : 'CONTRACTING_RANGE';
  return { available: true, state };
}

export function computeVolRegime(bars: EnrichedBar[], lookback = 168): QuantBundle['volRegime'] {
  const vals: number[] = [];
  for (const b of bars.slice(-lookback)) {
    if (!Number.isNaN(b.atr) && b.close > 0) vals.push((b.atr / b.close) * 100);
  }
  if (vals.length < 24) return { code: 'NORMAL', atrPct: null, percentile: 50 };
  const cur = vals[vals.length - 1];
  const pct = (vals.filter((v) => v <= cur).length / vals.length) * 100;
  const code = pct >= 90 || cur >= 4.0 ? 'EXTREME' : pct >= 70 || cur >= 2.5 ? 'HIGH' : pct <= 25 ? 'LOW' : 'NORMAL';
  return { code, atrPct: Number(cur.toFixed(3)), percentile: Number(pct.toFixed(1)) };
}

export function computeVwm(bars: EnrichedBar[], period = 14): number {
  if (bars.length <= period) return 0;
  const d = bars.slice(-(period + 1));
  let rv = 0, vv = 0;
  for (let i = 1; i < d.length; i++) {
    const r = d[i - 1].close > 0 ? (d[i].close - d[i - 1].close) / d[i - 1].close : 0;
    rv += r * d[i].volume;
    vv += d[i].volume;
  }
  return vv > 0 ? Number(((rv / vv) * 100).toFixed(3)) : 0;
}

export function computeTrapGuard(bars: EnrichedBar[]): QuantBundle['trapGuard'] {
  const last = bars[bars.length - 1];
  const prev = bars.length > 1 ? bars[bars.length - 2] : last;
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const rng = Math.max(last.high - last.low, 1e-12);
  const avgVol = bars.slice(-20).reduce((s, b) => s + b.volume, 0) / Math.max(1, Math.min(20, bars.length));
  const volRatio = avgVol > 0 ? last.volume / avgVol : 1;
  const atr = Number.isNaN(last.atr) ? last.close * 0.01 : last.atr;

  const flags: string[] = [];
  let overextended = false;
  if (!Number.isNaN(last.ema20) && atr > 0 && last.close - last.ema20 > 2.5 * atr) {
    overextended = true;
    flags.push('السعر ممتد فوق EMA20 بأكثر من 2.5×ATR — لا تطارد السعر');
  }
  if (!Number.isNaN(last.rsi) && last.rsi >= 72) {
    overextended = true;
    flags.push(`تشبع شرائي حاد (RSI ${Math.round(last.rsi)}) — مخاطرة تصحيح`);
  }

  let fakeBreakout = false;
  if (upperWick > Math.max(body * 2, rng * 0.55) && last.close < last.high - 0.5 * atr) {
    fakeBreakout = true;
    flags.push('ذيل علوي طويل (رفض سعري / احتمال اختراق كاذب)');
  }

  const movePct = prev.close > 0 ? (Math.abs(last.close - prev.close) / prev.close) * 100 : 0;
  let pumpDump = false;
  if (movePct >= 8 && volRatio >= 3.5) {
    pumpDump = true;
    flags.push(`قفزة عنيفة (${movePct.toFixed(1)}%) بحجم ${volRatio.toFixed(1)}x — خطر Pump & Dump`);
  }

  return { overextended, fakeBreakout, pumpDump, blocked: overextended || fakeBreakout || pumpDump, flags };
}

export function computeQuantBundle(bars: EnrichedBar[]): QuantBundle {
  return {
    ichimoku: computeIchimoku(bars),
    volumeProfile: computeVolumeProfile(bars),
    anchoredVwap: computeAnchoredVwap(bars),
    cvd: computeCvdProxy(bars),
    structure: computeMarketStructure(bars),
    volRegime: computeVolRegime(bars),
    vwm: computeVwm(bars),
    trapGuard: computeTrapGuard(bars),
  };
}
