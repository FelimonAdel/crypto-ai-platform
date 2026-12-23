import type { Impact, IndicatorLatest, IndicatorSeries, Kline, Trend } from '../types';

export interface EnrichedBar extends Kline {
  ema20: number;
  ema50: number;
  ema200: number;
  bb_mid: number;
  bb_upper: number;
  bb_lower: number;
  rsi: number;
  macd: number;
  macd_signal: number;
  macd_hist: number;
  atr: number;
  adx: number;
  plus_di: number;
  minus_di: number;
  stoch_k: number;
  stoch_d: number;
  vol_ma20: number;
  obv: number;
}

function emaArray(vals: number[], period: number): number[] {
  const out = new Array<number>(vals.length).fill(NaN);
  if (!vals.length) return out;
  const k = 2 / (period + 1);
  let e = vals[0];
  out[0] = e;
  for (let i = 1; i < vals.length; i++) {
    const v = vals[i];
    if (Number.isNaN(v)) {
      out[i] = e;
      continue;
    }
    e = Number.isNaN(e) ? v : v * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function smaArray(vals: number[], period: number): number[] {
  const out = new Array<number>(vals.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= period) sum -= vals[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function computeIndicators(klines: Kline[]): EnrichedBar[] {
  const n = klines.length;
  if (!n) return [];
  const closes = klines.map((k) => k.close);
  const highs = klines.map((k) => k.high);
  const lows = klines.map((k) => k.low);
  const vols = klines.map((k) => k.volume);

  const ema20 = emaArray(closes, 20);
  const ema50 = emaArray(closes, 50);
  const ema200 = emaArray(closes, 200);
  const vol_ma20 = smaArray(vols, 20);

  // Bollinger Bands (20, 2) — sample std (ddof=1) matching pandas rolling(20).std()
  const bb_mid = smaArray(closes, 20);
  const bb_upper = new Array<number>(n).fill(NaN);
  const bb_lower = new Array<number>(n).fill(NaN);
  for (let i = 19; i < n; i++) {
    const m = bb_mid[i];
    let sq = 0;
    for (let j = i - 19; j <= i; j++) {
      const d = closes[j] - m;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / 19);
    bb_upper[i] = m + 2 * sd;
    bb_lower[i] = m - 2 * sd;
  }

  // RSI (14) Wilder
  const rsi = new Array<number>(n).fill(NaN);
  if (n > 14) {
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = 1; i <= 14; i++) {
      const ch = closes[i] - closes[i - 1];
      if (ch > 0) avgGain += ch;
      else avgLoss -= ch;
    }
    avgGain /= 14;
    avgLoss /= 14;
    rsi[14] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = 15; i < n; i++) {
      const ch = closes[i] - closes[i - 1];
      const g = ch > 0 ? ch : 0;
      const l = ch < 0 ? -ch : 0;
      avgGain = (avgGain * 13 + g) / 14;
      avgLoss = (avgLoss * 13 + l) / 14;
      rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }

  // MACD (12, 26, 9)
  const ema12 = emaArray(closes, 12);
  const ema26 = emaArray(closes, 26);
  const macd = closes.map((_, i) => ema12[i] - ema26[i]);
  const macd_signal = emaArray(macd, 9);
  const macd_hist = macd.map((v, i) => v - macd_signal[i]);

  // ATR & ADX / DI (14)
  const tr = new Array<number>(n).fill(0);
  const pdm = new Array<number>(n).fill(0);
  const mdm = new Array<number>(n).fill(0);
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    );
    const up = highs[i] - highs[i - 1];
    const dn = lows[i - 1] - lows[i];
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  const atr = new Array<number>(n).fill(NaN);
  const plus_di = new Array<number>(n).fill(NaN);
  const minus_di = new Array<number>(n).fill(NaN);
  const dx = new Array<number>(n).fill(NaN);
  const adx = new Array<number>(n).fill(NaN);
  if (n > 14) {
    let atrS = 0,
      pS = 0,
      mS = 0;
    for (let i = 1; i <= 14; i++) {
      atrS += tr[i];
      pS += pdm[i];
      mS += mdm[i];
    }
    atr[14] = atrS / 14;
    for (let i = 15; i < n; i++) {
      atrS = atrS - atrS / 14 + tr[i];
      pS = pS - pS / 14 + pdm[i];
      mS = mS - mS / 14 + mdm[i];
      atr[i] = atrS / 14;
      const pdi = atrS > 0 ? (100 * pS) / atrS : 0;
      const mdi = atrS > 0 ? (100 * mS) / atrS : 0;
      plus_di[i] = pdi;
      minus_di[i] = mdi;
      dx[i] = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    }
    if (n > 28) {
      let adxVal = 0;
      for (let i = 15; i <= 28; i++) adxVal += dx[i] || 0;
      adxVal /= 14;
      adx[28] = adxVal;
      for (let i = 29; i < n; i++) {
        adxVal = (adxVal * 13 + (dx[i] || 0)) / 14;
        adx[i] = adxVal;
      }
    }
  }

  // Stochastic (14, 3, 3) — preserve NaN instead of injecting fake 50
  const rawK = new Array<number>(n).fill(NaN);
  for (let i = 13; i < n; i++) {
    let hi = -Infinity,
      lo = Infinity;
    for (let j = i - 13; j <= i; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    rawK[i] = hi > lo ? ((closes[i] - lo) / (hi - lo)) * 100 : 50;
  }
  const smaValid = (arr: number[], period: number): number[] => {
    const out = new Array<number>(arr.length).fill(NaN);
    for (let i = period - 1; i < arr.length; i++) {
      let s = 0, ok = true;
      for (let j = i - period + 1; j <= i; j++) {
        if (Number.isNaN(arr[j])) { ok = false; break; }
        s += arr[j];
      }
      if (ok) out[i] = s / period;
    }
    return out;
  };
  const stoch_k = smaValid(rawK, 3);
  const stoch_d = smaValid(stoch_k, 3);

  // OBV
  const obv = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (closes[i] > closes[i - 1]) obv[i] = obv[i - 1] + vols[i];
    else if (closes[i] < closes[i - 1]) obv[i] = obv[i - 1] - vols[i];
    else obv[i] = obv[i - 1];
  }

  return klines.map((k, i) => ({
    ...k,
    ema20: i >= 19 ? ema20[i] : NaN,
    ema50: i >= 49 ? ema50[i] : NaN,
    ema200: i >= 199 ? ema200[i] : NaN,
    bb_mid: bb_mid[i],
    bb_upper: bb_upper[i],
    bb_lower: bb_lower[i],
    rsi: rsi[i],
    macd: macd[i],
    macd_signal: macd_signal[i],
    macd_hist: macd_hist[i],
    atr: atr[i],
    adx: adx[i],
    plus_di: plus_di[i],
    minus_di: minus_di[i],
    stoch_k: stoch_k[i],
    stoch_d: stoch_d[i],
    vol_ma20: vol_ma20[i],
    obv: obv[i],
  }));
}

export function trendOf(ind: EnrichedBar[]): Trend {
  if (!ind.length) return 'SIDEWAYS';
  const r = ind[ind.length - 1];
  if (Number.isNaN(r.ema50)) return 'SIDEWAYS';
  if (r.close > r.ema50 && r.ema20 > r.ema50) return 'UP';
  if (r.close < r.ema50 && r.ema20 < r.ema50) return 'DOWN';
  return 'SIDEWAYS';
}

export function technicalAnalysis(ind: EnrichedBar[]): {
  score: number;
  reasons: { text: string; impact: Impact }[];
} {
  if (!ind.length) return { score: 0, reasons: [] };
  const r = ind[ind.length - 1];
  const prev = ind.length > 1 ? ind[ind.length - 2] : r;
  const c = r.close;
  let score = 0;
  const reasons: { text: string; impact: Impact }[] = [];

  const add = (pts: number, text: string, impact: Impact) => {
    score += pts;
    reasons.push({ text, impact });
  };

  if (!Number.isNaN(r.ema200) && r.ema200 > 0) {
    const pct = ((c / r.ema200 - 1) * 100).toFixed(1);
    if (c > r.ema200) add(12, `السعر فوق متوسط 200 (+${pct}%) — الاتجاه العام صاعد`, 'bullish');
    else add(-12, `السعر تحت متوسط 200 (${pct}%) — الاتجاه العام هابط`, 'bearish');
  }
  if (!Number.isNaN(r.ema50)) {
    if (r.ema20 > r.ema50) add(10, 'المتوسط 20 فوق المتوسط 50 — زخم صاعد على المدى القصير', 'bullish');
    else add(-10, 'المتوسط 20 تحت المتوسط 50 — زخم هابط على المدى القصير', 'bearish');
  }
  if (!Number.isNaN(r.ema200) && !Number.isNaN(r.ema50)) {
    score += r.ema50 > r.ema200 ? 6 : -6;
  }

  if (!Number.isNaN(r.rsi)) {
    const rv = r.rsi;
    if (rv < 25) add(18, `RSI عند ${rv.toFixed(0)} — تشبع بيعي قوي، احتمال ارتداد`, 'bullish');
    else if (rv < 32) add(10, `RSI عند ${rv.toFixed(0)} — منطقة تشبع بيعي`, 'bullish');
    else if (rv > 78) add(-18, `RSI عند ${rv.toFixed(0)} — تشبع شرائي قوي، احتمال تصحيح`, 'bearish');
    else if (rv > 70) add(-10, `RSI عند ${rv.toFixed(0)} — منطقة تشبع شرائي`, 'bearish');
    else if (rv >= 55) add(5, `RSI عند ${rv.toFixed(0)} — زخم إيجابي`, 'bullish');
    else if (rv <= 45) add(-5, `RSI عند ${rv.toFixed(0)} — زخم سلبي`, 'bearish');
  }

  if (!Number.isNaN(r.macd_hist)) {
    if (r.macd_hist > 0 && prev.macd_hist <= 0) add(14, 'تقاطع MACD إيجابي حديث (إشارة شراء)', 'bullish');
    else if (r.macd_hist < 0 && prev.macd_hist >= 0) add(-14, 'تقاطع MACD سلبي حديث (إشارة بيع)', 'bearish');
    else if (r.macd_hist > 0) add(r.macd_hist > prev.macd_hist ? 6 : 2, 'MACD إيجابي', 'bullish');
    else add(r.macd_hist < prev.macd_hist ? -6 : -2, 'MACD سلبي', 'bearish');
  }

  if (!Number.isNaN(r.adx)) {
    if (r.adx > 25) {
      if (r.plus_di > r.minus_di) add(8, `ADX = ${r.adx.toFixed(0)} — اتجاه صاعد قوي`, 'bullish');
      else add(-8, `ADX = ${r.adx.toFixed(0)} — اتجاه هابط قوي`, 'bearish');
    } else {
      reasons.push({ text: `ADX = ${r.adx.toFixed(0)} — السوق عرضي بدون اتجاه واضح`, impact: 'neutral' });
    }
  }

  if (!Number.isNaN(r.stoch_k) && !Number.isNaN(r.stoch_d)) {
    if (r.stoch_k < 20 && r.stoch_k > r.stoch_d)
      add(8, 'الاستوكاستك يتقاطع لأعلى من منطقة التشبع البيعي', 'bullish');
    else if (r.stoch_k > 80 && r.stoch_k < r.stoch_d)
      add(-8, 'الاستوكاستك يتقاطع لأسفل من منطقة التشبع الشرائي', 'bearish');
  }

  const width = r.bb_upper - r.bb_lower;
  if (!Number.isNaN(width) && width > 0) {
    const pos = (c - r.bb_lower) / width;
    if (pos < 0.05) add(8, 'السعر عند/تحت الحد السفلي لبولينجر', 'bullish');
    else if (pos > 0.95) add(-8, 'السعر عند/فوق الحد العلوي لبولينجر', 'bearish');
  }

  if (!Number.isNaN(r.vol_ma20) && r.vol_ma20 > 0) {
    const vr = r.volume / r.vol_ma20;
    if (vr > 1.8) {
      if (c > r.open) add(7, `حجم تداول مرتفع (${vr.toFixed(1)}x) مع شمعة صاعدة — دخول مشترين`, 'bullish');
      else add(-7, `حجم تداول مرتفع (${vr.toFixed(1)}x) مع شمعة هابطة — ضغط بيع`, 'bearish');
    }
  }

  if (ind.length >= 30) {
    const tail = ind.slice(-30);
    if (tail.every((b) => !Number.isNaN(b.rsi))) {
      const a = tail.slice(0, 15);
      const b = tail.slice(15);
      const minLowA = Math.min(...a.map((x) => x.low));
      const minLowB = Math.min(...b.map((x) => x.low));
      const minRsiA = Math.min(...a.map((x) => x.rsi));
      const minRsiB = Math.min(...b.map((x) => x.rsi));
      const maxHiA = Math.max(...a.map((x) => x.high));
      const maxHiB = Math.max(...b.map((x) => x.high));
      const maxRsiA = Math.max(...a.map((x) => x.rsi));
      const maxRsiB = Math.max(...b.map((x) => x.rsi));
      if (minLowB < minLowA && minRsiB > minRsiA + 2)
        add(10, 'انحراف إيجابي (Bullish Divergence) بين السعر و RSI', 'bullish');
      else if (maxHiB > maxHiA && maxRsiB < maxRsiA - 2)
        add(-10, 'انحراف سلبي (Bearish Divergence) بين السعر و RSI', 'bearish');
    }
  }

  return { score: Math.max(-100, Math.min(100, score)), reasons };
}

export function findLevels(
  ind: EnrichedBar[],
  lookback = 360,
  win = 5,
  maxLevels = 3,
): { support: number[]; resistance: number[] } {
  const d = ind.slice(-lookback);
  if (d.length < win * 3) return { support: [], resistance: [] };
  const pts: number[] = [];
  for (let i = win; i < d.length - win; i++) {
    let isHi = true;
    let isLo = true;
    for (let j = i - win; j <= i + win; j++) {
      if (d[j].high > d[i].high) isHi = false;
      if (d[j].low < d[i].low) isLo = false;
    }
    if (isHi) pts.push(d[i].high);
    if (isLo) pts.push(d[i].low);
  }
  pts.sort((a, b) => a - b);
  const last = d[d.length - 1];
  const price = last.close;
  const atr = !Number.isNaN(last.atr) && last.atr > 0 ? last.atr : price * 0.01;
  const tol = Math.max(atr * 0.6, price * 0.002);

  const clusters: number[][] = [];
  for (const p of pts) {
    if (clusters.length) {
      const cl = clusters[clusters.length - 1];
      const mean = cl.reduce((s, v) => s + v, 0) / cl.length;
      if (Math.abs(p - mean) <= tol) {
        cl.push(p);
        continue;
      }
    }
    clusters.push([p]);
  }
  const levels = clusters.map((cl) => ({
    price: cl.reduce((s, v) => s + v, 0) / cl.length,
    strength: cl.length,
  }));
  const sup = levels
    .filter((lv) => lv.price < price - tol * 0.25)
    .sort((a, b) => b.price - a.price)
    .slice(0, 6)
    .sort((a, b) => b.strength - a.strength || b.price - a.price)
    .slice(0, maxLevels)
    .map((x) => x.price)
    .sort((a, b) => b - a);

  const res = levels
    .filter((lv) => lv.price > price + tol * 0.25)
    .sort((a, b) => a.price - b.price)
    .slice(0, 6)
    .sort((a, b) => b.strength - a.strength || a.price - b.price)
    .slice(0, maxLevels)
    .map((x) => x.price)
    .sort((a, b) => a - b);

  return { support: sup, resistance: res };
}

export function detectPatterns(
  ind: EnrichedBar[],
  lookback = 120,
): { time: number; name: string; direction: 'bullish' | 'bearish' }[] {
  const d = ind.slice(-(lookback + 3));
  const out: { time: number; name: string; direction: 'bullish' | 'bearish' }[] = [];
  for (let i = 3; i < d.length; i++) {
    const cur = d[i];
    const prev = d[i - 1];
    const body = Math.abs(cur.close - cur.open);
    const rng = cur.high - cur.low;
    if (rng <= 0) continue;
    const upper = cur.high - Math.max(cur.open, cur.close);
    const lower = Math.min(cur.open, cur.close) - cur.low;
    const prevBody = Math.abs(prev.close - prev.open);
    const downtrend = !Number.isNaN(prev.ema20) && prev.close < prev.ema20;
    const uptrend = !Number.isNaN(prev.ema20) && prev.close > prev.ema20;

    if (
      prev.close < prev.open &&
      cur.close > cur.open &&
      cur.close >= prev.open &&
      cur.open <= prev.close &&
      body > prevBody
    ) {
      out.push({ time: cur.time, name: 'ابتلاع شرائي', direction: 'bullish' });
    } else if (
      prev.close > prev.open &&
      cur.close < cur.open &&
      cur.close <= prev.open &&
      cur.open >= prev.close &&
      body > prevBody
    ) {
      out.push({ time: cur.time, name: 'ابتلاع بيعي', direction: 'bearish' });
    } else if (downtrend && lower > 2 * body && upper < body * 0.6 && body / rng > 0.1) {
      out.push({ time: cur.time, name: 'مطرقة', direction: 'bullish' });
    } else if (uptrend && upper > 2 * body && lower < body * 0.6 && body / rng > 0.1) {
      out.push({ time: cur.time, name: 'شهاب', direction: 'bearish' });
    }
  }
  for (let i = 1; i < ind.length; i++) {
    const a = ind[i - 1];
    const b = ind[i];
    if (!Number.isNaN(a.ema50) && !Number.isNaN(a.ema200) && !Number.isNaN(b.ema50) && !Number.isNaN(b.ema200)) {
      if (a.ema50 <= a.ema200 && b.ema50 > b.ema200)
        out.push({ time: b.time, name: 'تقاطع ذهبي (50/200)', direction: 'bullish' });
      else if (a.ema50 >= a.ema200 && b.ema50 < b.ema200)
        out.push({ time: b.time, name: 'تقاطع الموت (50/200)', direction: 'bearish' });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out.slice(-25);
}

export function buildSeriesAndLatest(
  ind: EnrichedBar[],
  chartLimit = 500,
): { series: IndicatorSeries; latest: IndicatorLatest } {
  const cut = ind.slice(-chartLimit);
  const pick = (fn: (b: EnrichedBar) => number) =>
    cut.filter((b) => !Number.isNaN(fn(b)) && Number.isFinite(fn(b))).map((b) => ({ time: b.time, value: fn(b) }));

  const last = ind[ind.length - 1];
  const price = last?.close ?? 0;
  const atr = last && !Number.isNaN(last.atr) ? last.atr : null;
  const bbW = last ? last.bb_upper - last.bb_lower : 0;

  return {
    series: {
      ema20: pick((b) => b.ema20),
      ema50: pick((b) => b.ema50),
      ema200: pick((b) => b.ema200),
      bb_upper: pick((b) => b.bb_upper),
      bb_mid: pick((b) => b.bb_mid),
      bb_lower: pick((b) => b.bb_lower),
      rsi: pick((b) => b.rsi),
      macd: pick((b) => b.macd),
      macd_signal: pick((b) => b.macd_signal),
      macd_hist: pick((b) => b.macd_hist),
    },
    latest: last
      ? {
          rsi: Number.isNaN(last.rsi) ? null : Number(last.rsi.toFixed(2)),
          macd: Number.isNaN(last.macd) ? null : last.macd,
          macd_signal: Number.isNaN(last.macd_signal) ? null : last.macd_signal,
          adx: Number.isNaN(last.adx) ? null : Number(last.adx.toFixed(2)),
          atr: atr,
          atr_pct: atr && price ? Number(((atr / price) * 100).toFixed(3)) : null,
          stoch_k: Number.isNaN(last.stoch_k) ? null : Number(last.stoch_k.toFixed(2)),
          stoch_d: Number.isNaN(last.stoch_d) ? null : Number(last.stoch_d.toFixed(2)),
          ema20: Number.isNaN(last.ema20) ? null : last.ema20,
          ema50: Number.isNaN(last.ema50) ? null : last.ema50,
          ema200: Number.isNaN(last.ema200) ? null : last.ema200,
          volume_ratio:
            !Number.isNaN(last.vol_ma20) && last.vol_ma20 > 0
              ? Number((last.volume / last.vol_ma20).toFixed(2))
              : null,
          bb_position: !Number.isNaN(bbW) && bbW > 0 ? Number(((price - last.bb_lower) / bbW).toFixed(3)) : null,
        }
      : {},
  };
}
