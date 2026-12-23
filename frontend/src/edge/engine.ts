/**
 * Live Edge Engine: runs directly inside the user's browser on GitHub Pages (zero backend lag, zero 502s).
 * Combines:
 *  - Pre-computed LightGBM AI predictions & self-learning metrics from `data/ai-snapshot.json`
 *  - Real-time Binance REST candles, Futures whale positioning, and Fear & Greed (all CORS-enabled)
 *  - Browser-side technical indicators, S/R levels, candlestick patterns & all 5 specialist schools
 */
import type {
  AdvisorDecision,
  AdvisorHistoryResponse,
  AiStatus,
  Analysis,
  CoinDecision,
  CoinRow,
  ExpertSchool,
  FearGreed,
  Interval,
  Kline,
  MarketPulse,
  OptimalResponse,
  Overview,
  Signal,
  SignalRow,
  TelegramStatus,
  TimeframeSnap,
  Trend,
  WhaleData,
} from '../types';
import {
  buildSeriesAndLatest,
  computeIndicators,
  detectPatterns,
  findLevels,
  technicalAnalysis,
  trendOf,
  type EnrichedBar,
} from './indicators';
import { fetchOrderBookShield } from './depth';
import { solveOrDecision, type NewsInput } from './optimizer';
import { computeQuantBundle } from './quant';

import { binance as fetchBinanceJson } from '../live/quotes';
const FAPI = 'https://fapi.binance.com';
const FNG_URL = 'https://api.alternative.me/fng/?limit=1';

const FNG_LABELS: Record<string, string> = {
  'Extreme Fear': 'خوف شديد (منطقة تجميع تاريخية)',
  Fear: 'خوف في السوق',
  Neutral: 'حياد وتوازن',
  Greed: 'طمع وحماس',
  'Extreme Greed': 'طمع مفرط (احتمال تصحيح)',
};

const OPINION_AR: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'رأيي: شراء',
  SELL: 'رأيي: بيع',
  WAIT: 'رأيي: انتظار',
};
const FINAL_AR: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'اشتري',
  SELL: 'بيع',
  WAIT: 'انتظر',
};

const INTERVAL_SEC: Record<Interval, number> = {
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

interface AiSnapshot {
  hourly?: Record<string, number[][]>;
  consistency_report?: { safe_mode_required?: boolean };
  generated_at: number;
  mode: string;
  overview: Overview;
  advisor: AdvisorDecision;
  advisor_history: AdvisorHistoryResponse;
  optimal: OptimalResponse;
  market_pulse: MarketPulse;
  news?: NewsInput | null;
  signals: SignalRow[];
  ai_status: AiStatus;
  telegram: TelegramStatus;
}

type CoinMeta = CoinRow & {
  ml_score?: number | null;
  technical_score?: number | null;
  expected_returns?: Record<string, number | null> | null;
};

let snapPromise: Promise<AiSnapshot | null> | null = null;
let snapLoadedAt = 0;
let cachedSnap: AiSnapshot | null = null;

const klineCache = new Map<string, { at: number; data: Kline[] }>();
const whaleCache = new Map<string, { at: number; data: WhaleData }>();
let fngCache: { at: number; data: FearGreed } | null = null;

function basePath(): string {
  const b = (import.meta as { env?: Record<string, string> }).env?.BASE_URL || '/';
  return b.endsWith('/') ? b : `${b}/`;
}

export async function loadSnapshot(force = false): Promise<AiSnapshot | null> {
  const now = Date.now();
  if (!force && cachedSnap && now - snapLoadedAt < 60_000) return cachedSnap;
  if (snapPromise) return snapPromise;

  snapPromise = (async () => {
    try {
      const url = `${basePath()}data/ai-snapshot.json?t=${Math.floor(now / 60_000)}`;
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (!res.ok) return cachedSnap;
      const json = (await res.json()) as AiSnapshot;
      cachedSnap = json;
      snapLoadedAt = Date.now();
      return json;
    } catch {
      return cachedSnap;
    } finally {
      snapPromise = null;
    }
  })();
  return snapPromise;
}

export async function edgeKlines(symbol: string, interval: Interval, limit = 500): Promise<Kline[]> {
  const sym = symbol.toUpperCase();
  const key = `${sym}_${interval}_${limit}`;
  const hit = klineCache.get(key);
  if (hit && Date.now() - hit.at < 25_000) return hit.data;

  const raw = await fetchBinanceJson<unknown[][]>(
    `/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=${limit}`,
  );
  const data: Kline[] = raw.map((r) => ({
    time: Math.floor(Number(r[0]) / 1000),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
    volume: Number(r[5]),
  }));
  if (!data.length || data.some((k, i) => ![k.open,k.close,k.high,k.low,k.time,k.volume].every(Number.isFinite)
      || k.low <= 0 || k.volume < 0 || k.low > Math.min(k.close,k.open) || k.high < Math.max(k.close,k.open)
      || (i > 0 && k.time <= data[i-1].time))) throw new Error('بيانات الشموع غير مكتملة');
  klineCache.set(key, { at: Date.now(), data });
  if (klineCache.size > 60) {
    const first = klineCache.keys().next().value;
    if (first) klineCache.delete(first);
  }
  return data;
}

async function fetchFearAndGreed(): Promise<FearGreed> {
  if (fngCache && Date.now() - fngCache.at < 5 * 60_000) return fngCache.data;
  try {
    const res = await fetch(FNG_URL, { signal: AbortSignal.timeout(3500) });
    if (res.ok) {
      const body = await res.json();
      const item = body?.data?.[0];
      const val = Number(item?.value ?? 50);
      const cls = String(item?.value_classification ?? 'Neutral');
      const data: FearGreed = {
        value: val,
        classification: cls,
        label_ar: FNG_LABELS[cls] ?? cls,
        specialist_note:
          val <= 25
            ? 'السوق في منطقة خوف شديد — تاريخياً فرصة تجميع تدريجي مع إدارة مخاطر.'
            : val >= 75
              ? 'السوق في طمع مرتفع — يُنصح بالحذر وجني الأرباح الجزئي.'
              : 'المزاج العام متوازن — القرار يعتمد على هيكل السعر وتأكيد الاتجاه.',
      };
      fngCache = { at: Date.now(), data };
      return data;
    }
  } catch {
    /* fallback to snapshot */
  }
  const snap = await loadSnapshot();
  return (
    snap?.market_pulse?.fear_greed ?? {
      value: 50,
      classification: 'Neutral',
      label_ar: 'حياد وتوازن',
      specialist_note: 'بيانات المزاج العام قيد التحديث.',
    }
  );
}

async function fetchWhales(symbol: string): Promise<WhaleData> {
  const sym = symbol.toUpperCase();
  const hit = whaleCache.get(sym);
  if (hit && Date.now() - hit.at < 90_000) return hit.data;

  const get = async (path: string) => {
    try {
      const r = await fetch(`${FAPI}${path}`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    }
  };

  const [top, globalR, taker, prem] = await Promise.all([
    get(`/futures/data/topLongShortPositionRatio?symbol=${sym}&period=1h&limit=1`),
    get(`/futures/data/globalLongShortAccountRatio?symbol=${sym}&period=1h&limit=1`),
    get(`/futures/data/takerlongshortRatio?symbol=${sym}&period=1h&limit=1`),
    get(`/fapi/v1/premiumIndex?symbol=${sym}`),
  ]);

  if (!Array.isArray(top) || !top.length) {
    const empty: WhaleData = { available: false };
    whaleCache.set(sym, { at: Date.now(), data: empty });
    return empty;
  }

  const row = top[0];
  const longP = Number(row.longAccount) * 100;
  const shortP = Number(row.shortAccount) * 100;
  const ratio = Number(row.longShortRatio);
  const retailLong = Array.isArray(globalR) && globalR.length ? Number(globalR[0].longAccount) * 100 : null;
  const takerRatio = Array.isArray(taker) && taker.length ? Number(taker[0].buySellRatio) : null;
  const funding = prem?.lastFundingRate !== undefined ? Number(prem.lastFundingRate) * 100 : null;

  const data: WhaleData = {
    available: true,
    whale_long_pct: Number(longP.toFixed(1)),
    whale_short_pct: Number(shortP.toFixed(1)),
    whale_ratio: Number(ratio.toFixed(2)),
    retail_long_pct: retailLong !== null ? Number(retailLong.toFixed(1)) : null,
    taker_buy_sell_ratio: takerRatio !== null ? Number(takerRatio.toFixed(2)) : null,
    funding_rate_pct: funding !== null ? Number(funding.toFixed(4)) : null,
  };
  whaleCache.set(sym, { at: Date.now(), data });
  return data;
}

function scoreToSignal(s: number): Signal {
  if (s >= 50) return 'STRONG_BUY';
  if (s >= 20) return 'BUY';
  if (s <= -50) return 'STRONG_SELL';
  if (s <= -20) return 'SELL';
  return 'HOLD';
}

function verdictOf(score: number): 'BUY' | 'SELL' | 'WAIT' {
  if (score >= 18) return 'BUY';
  if (score <= -18) return 'SELL';
  return 'WAIT';
}

function clip100(x: number): number {
  return Math.max(-100, Math.min(100, Math.round(x * 10) / 10));
}

function fmt6(x: number): string {
  return Number(x.toPrecision(6)).toString();
}

function buildSmcSchool(ind: EnrichedBar[], levels: { support: number[]; resistance: number[] }): ExpertSchool {
  if (ind.length < 45) {
    return {
      id: 'smc',
      name: 'مدرسة Smart Money وهيكل السوق',
      role: 'متخصص Price Action & SMC',
      verdict: 'WAIT',
      opinion: OPINION_AR.WAIT,
      score: 0,
      summary: 'بيانات الشموع غير كافية لتحليل هيكل السوق.',
      points: [],
    };
  }
  const last = ind[ind.length - 1];
  const c = last.close;
  const atr = !Number.isNaN(last.atr) && last.atr > 0 ? last.atr : c * 0.01;
  const prevW = ind.slice(-45, -20);
  const currW = ind.slice(-20, -1);
  const prevHi = Math.max(...prevW.map((b) => b.high));
  const prevLo = Math.min(...prevW.map((b) => b.low));
  const currHi = Math.max(...currW.map((b) => b.high));
  const currLo = Math.min(...currW.map((b) => b.low));

  let score = 0;
  const pts: string[] = [];
  if (c > currHi) {
    score += 38;
    pts.push(`كسر هيكل صاعد مباشر (Bullish BOS) أعلى القمة القريبة ${fmt6(currHi)}`);
  } else if (c < currLo) {
    score -= 38;
    pts.push(`كسر هيكل هابط مباشر (Bearish BOS) أسفل القاع القريب ${fmt6(currLo)}`);
  } else if (currHi > prevHi && currLo > prevLo) {
    score += 24;
    pts.push('هيكل السوق صاعد (قمم وقيعان متصاعدة HH / HL)');
  } else if (currHi < prevHi && currLo < prevLo) {
    score -= 24;
    pts.push('هيكل السوق هابط (قمم وقيعان متناقصة LH / LL)');
  } else {
    pts.push('السعر يتحرك داخل نطاق تجميع/تصريف عرضي بين القمة والقاع');
  }

  const r3 = ind.slice(-4, -1);
  const r3Lo = Math.min(...r3.map((b) => b.low));
  const r3Hi = Math.max(...r3.map((b) => b.high));
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  if (last.low < r3Lo && c > r3Lo && lowerWick > atr * 0.45) {
    score += 22;
    pts.push('سحب سيولة شرائي (Liquidity Sweep) أسفل قاع قريب مع إغلاق قوي لأعلى');
  } else if (last.high > r3Hi && c < r3Hi && upperWick > atr * 0.45) {
    score -= 22;
    pts.push('سحب سيولة بيعي (Upthrust / Sweep) أعلى قمة قريبة مع رفض سعري لأسفل');
  }

  if (levels.support.length && c - levels.support[0] <= 1.2 * atr) {
    score += 16;
    pts.push(`السعر يرتكز مباشرة أعلى منطقة طلب ودعم قوي (${fmt6(levels.support[0])})`);
  }
  if (levels.resistance.length && levels.resistance[0] - c <= 1.0 * atr) {
    score -= 14;
    pts.push(`السعر يواجه منطقة عرض ومقاومة قريبة (${fmt6(levels.resistance[0])})`);
  }

  score = clip100(score);
  const v = verdictOf(score);
  return {
    id: 'smc',
    name: 'مدرسة Smart Money وهيكل السوق',
    role: 'متخصص Price Action & SMC',
    verdict: v,
    opinion: OPINION_AR[v],
    score,
    summary:
      v === 'BUY'
        ? 'هيكل السوق وحركة السعر يدعمان التمركز الشرائي مع احترام مناطق الطلب.'
        : v === 'SELL'
          ? 'هيكل السوق يظهر ضغط تصريف وكسر مستويات دعم، الأفضل الحذر أو البيع.'
          : 'السعر في منطقة توازن هيكلي؛ الانتظار لحين كسر واضح (BOS) أو إعادة اختبار دعم.',
    points: pts.slice(0, 3),
  };
}

function buildWhaleSchool(ind: EnrichedBar[], whale: WhaleData): ExpertSchool {
  let score = 0;
  const pts: string[] = [];
  const last = ind[ind.length - 1];
  const volMa = !Number.isNaN(last.vol_ma20) && last.vol_ma20 > 0 ? last.vol_ma20 : 1;
  const vr = last.volume / volMa;
  const obvDiff = ind.length >= 15 ? last.obv - ind[ind.length - 12].obv : 0;

  if (whale.available && whale.whale_long_pct !== undefined) {
    const wl = whale.whale_long_pct;
    const ws = whale.whale_short_pct ?? 100 - wl;
    const wr = whale.whale_ratio ?? 1;
    if (wl >= 58) {
      score += 26;
      pts.push(`كبار المتداولين والحيتان متمركزون شراء بنسبة ${wl.toFixed(1)}% (نسبة L/S = ${wr.toFixed(2)})`);
    } else if (wl <= 44) {
      score -= 26;
      pts.push(`كبار المتداولين يميلون للبيع بنسبة ${ws.toFixed(1)}% (نسبة L/S = ${wr.toFixed(2)})`);
    } else {
      pts.push(`تمركز كبار المتداولين متوازن (${wl.toFixed(1)}% شراء مقابل ${ws.toFixed(1)}% بيع)`);
    }
    if (whale.taker_buy_sell_ratio !== null && whale.taker_buy_sell_ratio !== undefined) {
      const tk = whale.taker_buy_sell_ratio;
      if (tk >= 1.06) {
        score += 24;
        pts.push(`سيولة شرائية هجومية مباشرة (Taker = ${tk.toFixed(2)}x لصالح المشترين)`);
      } else if (tk <= 0.94) {
        score -= 24;
        pts.push(`ضغط بيع هجومي مباشر في السوق (Taker = ${tk.toFixed(2)}x لصالح البائعين)`);
      }
    }
    if (whale.funding_rate_pct !== null && whale.funding_rate_pct !== undefined) {
      const fr = whale.funding_rate_pct;
      if (fr < -0.015 && wl >= 54) {
        score += 16;
        pts.push(`تمويل سالب (${fr >= 0 ? '+' : ''}${fr.toFixed(3)}%) مع شراء حيتان — احتمال Short Squeeze`);
      } else if (fr > 0.045) {
        score -= 14;
        pts.push(`معدل تمويل مرتفع (${fr >= 0 ? '+' : ''}${fr.toFixed(3)}%) ينذر بتكدس مضاربين`);
      }
    }
  } else {
    pts.push('العملة تتداول فوري (Spot) فقط — التحليل مبني على تدفق السيولة التراكمي OBV');
  }

  if (obvDiff > 0) {
    score += 14;
    pts.push('مؤشر السيولة التراكمية OBV في اتجاه تجميع صاعد آخر 12 ساعة');
  } else if (obvDiff < 0) {
    score -= 14;
    pts.push('مؤشر السيولة التراكمية OBV يظهر خروج سيولة آخر 12 ساعة');
  }
  if (vr >= 1.5) {
    if (last.close >= last.open) {
      score += 14;
      pts.push(`طفرة حجم تداول (${vr.toFixed(1)}x ضعف المتوسط) تدعم الشمعة الصاعدة`);
    } else {
      score -= 14;
      pts.push(`طفرة حجم تداول بيعية (${vr.toFixed(1)}x ضعف المتوسط) تضغط على السعر`);
    }
  }

  score = clip100(score);
  const v = verdictOf(score);
  return {
    id: 'whales',
    name: 'مدرسة الحيتان وتدفق السيولة',
    role: 'متخصص Order-Flow & Institutional Data',
    verdict: v,
    opinion: OPINION_AR[v],
    score,
    summary:
      v === 'BUY'
        ? 'تدفق السيولة وتمركز كبار المتداولين يميلان بوضوح لصالح المشترين.'
        : v === 'SELL'
          ? 'بيانات العقود والسيولة الفورية تظهر تفوق البائعين وخروج سيولة.'
          : 'تدفق السيولة وتمركز الحيتان في حالة ترقب بدون انحياز حاد.',
    points: pts.slice(0, 3),
  };
}

function buildTrendSchool(tfs: Record<Interval, TimeframeSnap>, ind: EnrichedBar[]): ExpertSchool {
  const w: Record<Interval, number> = { '15m': 0.15, '1h': 0.3, '4h': 0.3, '1d': 0.25 };
  let score =
    tfs['15m'].score * w['15m'] +
    tfs['1h'].score * w['1h'] +
    tfs['4h'].score * w['4h'] +
    tfs['1d'].score * w['1d'];
  const keys: Interval[] = ['15m', '1h', '4h', '1d'];
  const up = keys.filter((k) => tfs[k].trend === 'UP' || tfs[k].score >= 12);
  const dn = keys.filter((k) => tfs[k].trend === 'DOWN' || tfs[k].score <= -12);
  const last = ind[ind.length - 1];
  const pts = [
    `الفريمات الصاعدة (${up.length}/4): ${up.join(', ') || 'لا يوجد'} | الهابطة (${dn.length}/4): ${dn.join(', ') || 'لا يوجد'}`,
  ];
  if (!Number.isNaN(last.ema200) && last.ema200 > 0) {
    const dist = (last.close / last.ema200 - 1) * 100;
    pts.push(`موقع السعر من متوسط EMA200 الأساسي: ${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%`);
  }
  if (!Number.isNaN(last.adx) && last.adx >= 25) {
    score *= 1.15;
    pts.push(`قوة الاتجاه ADX مرتفعة (${last.adx.toFixed(0)}) — الاتجاه حقيقي وقوي`);
  } else {
    pts.push(`قوة الاتجاه ADX هادئة (${Number.isNaN(last.adx) ? 20 : last.adx.toFixed(0)}) — السوق عرضي`);
  }
  score = clip100(score);
  const v = verdictOf(score);
  return {
    id: 'trend',
    name: 'مدرسة الاتجاه والفريمات المتعددة',
    role: 'متخصص Multi-Timeframe Trend',
    verdict: v,
    opinion: OPINION_AR[v],
    score,
    summary:
      v === 'BUY'
        ? 'توافق إيجابي عبر الفريمات الزمنية يدعم استمرار المسار الصاعد.'
        : v === 'SELL'
          ? 'المتوسطات والفريمات الكبرى تضغط لأسفل؛ الشراء عكس الاتجاه عالي المخاطرة.'
          : 'تضارب بين الفريمات القصيرة والكبيرة؛ يفضل انتظار توحد الاتجاه.',
    points: pts.slice(0, 3),
  };
}

function buildMomentumSchool(ind: EnrichedBar[]): ExpertSchool {
  const r = ind[ind.length - 1];
  const prev = ind.length > 1 ? ind[ind.length - 2] : r;
  let score = 0;
  const pts: string[] = [];
  const rv = Number.isNaN(r.rsi) ? 50 : r.rsi;
  if (rv < 28) {
    score += 30;
    pts.push(`مؤشر RSI في تشبع بيعي حاد (${rv.toFixed(1)}) — فرصة ارتداد قريبة`);
  } else if (rv >= 52 && rv <= 67) {
    score += 18;
    pts.push(`مؤشر RSI في نطاق زخم صاعد صحي (${rv.toFixed(1)})`);
  } else if (rv > 74) {
    score -= 28;
    pts.push(`مؤشر RSI متضخم في تشبع شرائي (${rv.toFixed(1)}) — خطر جني أرباح`);
  } else if (rv >= 33 && rv <= 46) {
    score -= 15;
    pts.push(`مؤشر RSI في منطقة زخم ضعيف (${rv.toFixed(1)}) تحت مستوى 50`);
  } else {
    pts.push(`مؤشر القوة النسبية RSI متوازن عند ${rv.toFixed(1)}`);
  }

  if (!Number.isNaN(r.macd_hist)) {
    if (r.macd_hist > 0 && prev.macd_hist <= 0) {
      score += 26;
      pts.push('تقاطع شرائي جديد على MACD Histogram');
    } else if (r.macd_hist < 0 && prev.macd_hist >= 0) {
      score -= 26;
      pts.push('تقاطع بيعي جديد على MACD Histogram');
    } else if (r.macd_hist > 0 && r.macd_hist > prev.macd_hist) {
      score += 14;
      pts.push('تسارع إيجابي متزايد في زخم MACD');
    } else if (r.macd_hist < 0 && r.macd_hist < prev.macd_hist) {
      score -= 14;
      pts.push('تسارع سلبي متزايد في زخم MACD');
    }
  }

  if (!Number.isNaN(r.stoch_k) && !Number.isNaN(r.stoch_d)) {
    if (r.stoch_k < 25 && r.stoch_k > r.stoch_d) {
      score += 16;
      pts.push(`ستوكاستيك يرتد صعوداً من التشبع البيعي (${r.stoch_k.toFixed(0)}/${r.stoch_d.toFixed(0)})`);
    } else if (r.stoch_k > 78 && r.stoch_k < r.stoch_d) {
      score -= 16;
      pts.push(`ستوكاستيك ينعكس هبوطاً من التشبع الشرائي (${r.stoch_k.toFixed(0)}/${r.stoch_d.toFixed(0)})`);
    }
  }
  score = clip100(score);
  const v = verdictOf(score);
  return {
    id: 'momentum',
    name: 'مدرسة الزخم والانحرافات السعرية',
    role: 'متخصص Momentum & Oscillators',
    verdict: v,
    opinion: OPINION_AR[v],
    score,
    summary:
      v === 'BUY'
        ? 'مؤشرات الزخم والتسارع تؤيد دخول المشترين بدون تضخم سعري.'
        : v === 'SELL'
          ? 'مؤشرات الزخم تظهر ضعفاً أو تشبعاً يستدعي الحذر وجني الأرباح.'
          : 'مؤشرات التذبذب في المنطقة المحايدة بانتظار دفعة زخم جديدة.',
    points: pts.slice(0, 3),
  };
}

function buildQuantAiSchool(
  coin: CoinMeta | undefined,
  liveTech: number,
  modelVersion: number | null,
): ExpertSchool {
  const ml = coin?.ml_score;
  const prob = coin?.prob_up;
  const exp = coin?.expected_returns ?? {};
  const pts: string[] = [];
  let score = liveTech;

  if (typeof ml === 'number' && typeof prob === 'number') {
    score = ml;
    pts.push(
      `نموذج التعلم الذاتي LightGBM (v${modelVersion ?? '—'}): إشارة كمّية ${ml >= 0 ? 'صاعدة' : 'هابطة'} (${(prob * 100).toFixed(1)}%)`,
    );
    if (exp['6'] !== undefined || exp['24'] !== undefined) {
      pts.push(
        `المسار الكمّي المتوقع: بعد 6س (${(exp['6'] ?? 0) >= 0 ? '+' : ''}${(exp['6'] ?? 0).toFixed(2)}%) وبعد 24س (${(exp['24'] ?? 0) >= 0 ? '+' : ''}${(exp['24'] ?? 0).toFixed(2)}%)`,
      );
    }
  } else {
    pts.push('التحليل الكمّي حي ومباشر من Binance — يتكامل مع أحدث تدريب LightGBM');
  }

  score = clip100(score);
  const v = verdictOf(score);
  return {
    id: 'quant_ai',
    name: 'المدرسة الكمّية والذكاء الاصطناعي',
    role: 'متخصص Quant & Self-Learning AI',
    verdict: v,
    opinion: OPINION_AR[v],
    score,
    summary:
      v === 'BUY'
        ? 'النماذج الإحصائية والتوقع المستقبلي للـ AI يرجحان كفة الصعود.'
        : v === 'SELL'
          ? 'التوقع الإحصائي للـ AI يرجح احتمالية التراجع خلال الساعات القادمة.'
          : 'الاحتمالات الإحصائية متقاربة؛ لا توجد أفضلية كمّية حادة حالياً.',
    points: pts.slice(0, 3),
  };
}

function buildTradePlan(
  price: number,
  atr: number,
  signal: Signal,
  levels: { support: number[]; resistance: number[] },
) {
  const s = signal.includes('BUY') ? 1 : signal.includes('SELL') ? -1 : 0;
  let sl: number;
  let tp1: number;
  let tp2: number;
  let action: string;
  if (s > 0) {
    sl = price - 1.5 * atr;
    if (levels.support.length && levels.support[0] > price - 3 * atr && levels.support[0] < price) {
      sl = Math.min(sl, levels.support[0] - 0.3 * atr);
    }
    tp1 = price + 2 * atr;
    if (levels.resistance.length && levels.resistance[0] > price + atr && levels.resistance[0] < price + 3 * atr) {
      tp1 = levels.resistance[0];
    }
    tp2 = price + 3.5 * atr;
    action = 'BUY';
  } else if (s < 0) {
    sl = price + 1.5 * atr;
    if (levels.resistance.length && levels.resistance[0] > price && levels.resistance[0] < price + 3 * atr) {
      sl = Math.max(sl, levels.resistance[0] + 0.3 * atr);
    }
    tp1 = price - 2 * atr;
    if (levels.support.length && levels.support[0] < price - atr && levels.support[0] > price - 3 * atr) {
      tp1 = levels.support[0];
    }
    tp2 = price - 3.5 * atr;
    action = 'SELL';
  } else {
    sl = price - 1.5 * atr;
    tp1 = price + 2 * atr;
    tp2 = price + 3.5 * atr;
    action = 'WAIT';
  }
  const rr = Math.abs(tp1 - price) / Math.max(Math.abs(price - sl), 1e-12);
  return { action, entry: price, stop_loss: sl, take_profit_1: tp1, take_profit_2: tp2, risk_reward: Number(rr.toFixed(2)) };
}

function blendScores(
  tech: number,
  ml: number | null | undefined,
  weights: { ml: number; technical: number },
  prob: number | null | undefined,
): { score: number; confidence: number } {
  if (typeof ml !== 'number') {
    return {
      score: Math.round(tech * 100) / 100,
      confidence: Math.min(0.8, Math.max(0.05, 0.25 + 0.4 * Math.min(1, Math.abs(tech) / 70))),
    };
  }
  const wMl = weights.ml ?? 0.5;
  const wT = weights.technical ?? 0.5;
  const comb = Math.max(-100, Math.min(100, (wMl * ml + wT * tech) / (wMl + wT || 1)));
  const agree = Math.sign(ml) === Math.sign(tech) && Math.abs(ml) > 10 && Math.abs(tech) > 10 ? 1 : 0;
  const p = typeof prob === 'number' ? prob : 0.5;
  const conf = Math.min(
    0.97,
    Math.max(0.05, 0.3 + 0.4 * Math.min(1, Math.abs(comb) / 70) + 0.15 * agree + 0.15 * Math.min(1, Math.abs(p - 0.5) / 0.15)),
  );
  return { score: Math.round(comb * 100) / 100, confidence: Math.round(conf * 1000) / 1000 };
}

// ------------------------------------------------------------------ Public Edge API
export async function edgeOverview(): Promise<Overview> {
  const snap = await loadSnapshot();
  if (snap?.overview?.coins?.length) {
    return snap.overview;
  }
  // Emergency fallback: fetch live universe straight from Binance REST
  const raw = await fetchBinanceJson<Record<string, string>[]>('/api/v3/ticker/24hr');
  const coins: CoinRow[] = raw
    .filter((t) => t.symbol?.endsWith('USDT') && /^[A-Z0-9]+$/.test(t.symbol) && !/^(USDC|FDUSD|TUSD|BUSD|DAI|USDP|USDD|PYUSD|EUR|XUSD|USDE|RLUSD|USD1|PAXG|XAUT)/.test(t.symbol))
    .map((t) => ({
      symbol: t.symbol,
      base: t.symbol.replace(/USDT$/, ''),
      price: Number(t.lastPrice),
      change_24h: Number(t.priceChangePercent),
      high_24h: Number(t.highPrice),
      low_24h: Number(t.lowPrice),
      quote_volume: Number(t.quoteVolume),
      signal: null,
      score: null,
      confidence: null,
      prob_up: null,
      forecast_24h: null,
      rsi: null,
      trend: null,
      analyzed_at: null,
    }))
    .sort((a, b) => (b.quote_volume ?? 0) - (a.quote_volume ?? 0));
  return {
    updated_at: Math.floor(Date.now() / 1000),
    stats: {
      total: coins.length,
      analyzed: 0,
      gainers: coins.filter((c) => (c.change_24h ?? 0) > 0).length,
      losers: coins.filter((c) => (c.change_24h ?? 0) < 0).length,
      buy_signals: 0,
      sell_signals: 0,
      ws_connected: true,
    },
    coins,
  };
}

export async function edgeAdvisor(): Promise<AdvisorDecision> {
  const snap = await loadSnapshot();
  if (snap?.advisor) return snap.advisor;
  return {
    updated_at: Math.floor(Date.now() / 1000),
    action: 'WAIT',
    action_ar: 'انتظر',
    headline: 'انتظر — جاري تحديث بيانات المستشار الحصري',
    instruction: 'البيانات الحية متصلة من Binance مباشرة، والذكاء الاصطناعي يحدّث القرار الدوري الآن.',
    screened_coins: 0,
    model_version: null,
    fear_greed: null,
    reasons: ['اتصال مباشر بـ Binance WebSocket بدون تأخير'],
    symbol: null,
    base: null,
    price: null,
    plan: null,
    advisors: [],
  };
}

export async function edgeAdvisorHistory(): Promise<AdvisorHistoryResponse> {
  const snap = await loadSnapshot();
  return (
    snap?.advisor_history ?? {
      items: [],
      summary: { total: 0, open: 0, closed: 0, wins: 0, losses: 0, win_rate_pct: null, avg_pnl_pct: null },
    }
  );
}

export async function edgeOptimal(): Promise<OptimalResponse> {
  const snap = await loadSnapshot();
  if (snap?.optimal) return snap.optimal;
  return {
    updated_at: Math.floor(Date.now() / 1000),
    screened_coins: 0,
    model_version: null,
    ai_status: 'idle',
    verdict: 'WAIT_NO_TRADE',
    headline: 'جاري تجهيز نتائج بوابات الفحص الستة...',
    buy_qualified: false,
    optimal_buy: null,
    runner_up_buys: [],
    optimal_sell: null,
    risk_notice: 'لا يوجد نظام يضمن ربح 100% — التزم دائماً بوقف الخسارة.',
  };
}

export async function edgeMarketPulse(): Promise<MarketPulse> {
  const [fng, btcWhales, snap] = await Promise.all([
    fetchFearAndGreed(),
    fetchWhales('BTCUSDT'),
    loadSnapshot(),
  ]);
  const coins = snap?.overview?.coins ?? [];
  const analyzed = coins.filter((c) => c.signal);
  const up = analyzed.filter((c) => c.trend === 'UP').length;
  const rsis = analyzed.map((c) => c.rsi).filter((x): x is number => typeof x === 'number');
  return {
    fear_greed: fng,
    btc_whales: btcWhales,
    breadth: {
      analyzed: analyzed.length,
      up_trend_pct: analyzed.length ? Number(((up / analyzed.length) * 100).toFixed(1)) : 0,
      avg_rsi: rsis.length ? Number((rsis.reduce((a, b) => a + b, 0) / rsis.length).toFixed(1)) : null,
    },
  };
}

export async function edgeSignals(limit = 100): Promise<SignalRow[]> {
  const snap = await loadSnapshot();
  return (snap?.signals ?? []).slice(0, limit);
}

export async function edgeAiStatus(): Promise<AiStatus> {
  const snap = await loadSnapshot();
  if (snap?.ai_status) return snap.ai_status;
  return {
    status: 'idle',
    model_version: null,
    trained_at: null,
    next_training_at: null,
    training_rows: 0,
    symbols_used: 0,
    metrics: {},
    live: {},
    weights: { ml: 0.5, technical: 0.5 },
    feature_importance: [],
    history: [],
    log: [],
  };
}

export async function edgeTelegramStatus(): Promise<TelegramStatus> {
  const snap = await loadSnapshot();
  return snap?.telegram ?? { configured: false };
}

export async function edgeAnalysis(symbol: string, interval: Interval): Promise<Analysis> {
  const sym = symbol.toUpperCase().endsWith('USDT') ? symbol.toUpperCase() : `${symbol.toUpperCase()}USDT`;
  const [klines, snap] = await Promise.all([edgeKlines(sym, interval, 500), loadSnapshot()]);
  const ind = computeIndicators(klines);
  const last = ind[ind.length - 1];
  const price = last?.close ?? 0;
  const atr = last && !Number.isNaN(last.atr) && last.atr > 0 ? last.atr : price * 0.01;
  const { score: tech, reasons } = technicalAnalysis(ind);
  const levels = findLevels(ind);
  const patterns = detectPatterns(ind);
  const { series, latest } = buildSeriesAndLatest(ind, 500);

  const coin = snap?.overview?.coins?.find((c) => c.symbol === sym) as CoinMeta | undefined;
  const weights = snap?.ai_status?.weights ?? { ml: 0.65, technical: 0.35 };
  const ml = coin?.ml_score ?? null;
  const prob = coin?.prob_up ?? null;
  const { score, confidence } = blendScores(tech, ml, weights, prob);
  const signal = scoreToSignal(score);
  const tradePlan = buildTradePlan(price, atr, signal, levels);

  // Build AI forecast path using snapshot expected_returns anchored to the LIVE price
  const forecast = [];
  const exp = coin?.expected_returns ?? {};
  if (last && Object.keys(exp).length > 0) {
    forecast.push({ time: last.time, value: price, lower: price, upper: price });
    const step = INTERVAL_SEC[interval];
    for (const h of [1, 3, 6, 12, 24]) {
      const pct = exp[String(h)];
      if (typeof pct !== 'number' || h * 3600 % step !== 0 || !coin?.analyzed_at ||
          Date.now() / 1000 - coin.analyzed_at >= Math.min(h * 3600, 7200)) continue;
      const mid = (coin.referencePrice ?? coin.price ?? price) * (1 + pct / 100);
      const band = Math.max(0.008, (atr / price) * Math.sqrt(h) * 0.9);
      forecast.push({
        time: last.time + Math.round((h * 3600) / step) * step,
        value: mid,
        lower: mid * (1 - band),
        upper: mid * (1 + band),
      });
    }
    if (typeof prob === 'number' && typeof exp['6'] === 'number') {
      reasons.unshift({
        text: `الذكاء الاصطناعي (LightGBM v${snap?.ai_status?.model_version ?? '—'}): احتمال الصعود خلال 6س = ${(prob * 100).toFixed(0)}% والتوقع ${exp['6'] >= 0 ? 'صعود' : 'هبوط'} ${exp['6'] >= 0 ? '+' : ''}${exp['6'].toFixed(2)}%`,
        impact: prob > 0.52 ? 'bullish' : prob < 0.48 ? 'bearish' : 'neutral',
      });
    }
  }

  for (const p of patterns.slice(-3)) {
    reasons.push({ text: `نموذج شموع: ${p.name}`, impact: p.direction });
  }
  if (levels.support.length) reasons.push({ text: `أقرب دعم عند ${fmt6(levels.support[0])}`, impact: 'neutral' });
  if (levels.resistance.length) reasons.push({ text: `أقرب مقاومة عند ${fmt6(levels.resistance[0])}`, impact: 'neutral' });

  return {
    symbol: sym,
    interval,
    price,
    signal,
    score,
    confidence,
    prob_up: prob,
    technical_score: Math.round(tech * 100) / 100,
    ml_score: ml,
    weights: ml !== null ? weights : { ml: 0, technical: 1 },
    expected_returns: exp,
    forecast,
    indicators: { series, latest },
    levels,
    patterns,
    trade_plan: tradePlan,
    reasons,
    history_markers: [],
    backtest: { trades: 0, win_rate: null, total_return_pct: null },
    model_version: snap?.ai_status?.model_version ?? null,
  };
}

export async function edgeDecision(symbol: string, opts?: { isHeld?: boolean }): Promise<CoinDecision> {
  const sym = symbol.toUpperCase().endsWith('USDT') ? symbol.toUpperCase() : `${symbol.toUpperCase()}USDT`;
  const [k15, k1h, k4h, k1d, whales, fng, snap, orderBook] = await Promise.all([
    edgeKlines(sym, '15m', 220),
    edgeKlines(sym, '1h', 280),
    edgeKlines(sym, '4h', 220),
    edgeKlines(sym, '1d', 200),
    fetchWhales(sym),
    fetchFearAndGreed(),
    loadSnapshot(),
    fetchOrderBookShield(sym),
  ]);

  const snapOf = (kl: Kline[]): TimeframeSnap => {
    if (kl.length < 55) return { trend: 'SIDEWAYS', score: 0, rsi: null };
    const ind = computeIndicators(kl);
    const { score } = technicalAnalysis(ind);
    const r = ind[ind.length - 1];
    return {
      trend: trendOf(ind) as Trend,
      score: Math.round(score * 10) / 10,
      rsi: Number.isNaN(r.rsi) ? null : Math.round(r.rsi * 10) / 10,
    };
  };

  const tfs: Record<Interval, TimeframeSnap> = {
    '15m': snapOf(k15),
    '1h': snapOf(k1h),
    '4h': snapOf(k4h),
    '1d': snapOf(k1d),
  };

  const ind1h = computeIndicators(k1h);
  const last = ind1h[ind1h.length - 1];
  const price = last?.close ?? 0;
  const atr = last && !Number.isNaN(last.atr) && last.atr > 0 ? last.atr : price * 0.01;
  const levels = findLevels(ind1h);
  const { score: tech1h } = technicalAnalysis(ind1h);

  const coin = snap?.overview?.coins?.find((c) => c.symbol === sym) as CoinMeta | undefined;
  const weights = snap?.ai_status?.weights ?? { ml: 0.65, technical: 0.35 };
  const schools: ExpertSchool[] = [
    buildQuantAiSchool(coin, tech1h, snap?.ai_status?.model_version ?? null),
    buildSmcSchool(ind1h, levels),
    buildWhaleSchool(ind1h, whales),
    buildTrendSchool(tfs, ind1h),
    buildMomentumSchool(ind1h),
  ];

  const buyVotes = schools.filter((s) => s.verdict === 'BUY').length;
  const sellVotes = schools.filter((s) => s.verdict === 'SELL').length;
  const waitVotes = schools.length - buyVotes - sellVotes;

  const wMap: Record<string, number> = { quant_ai: 0.3, smc: 0.2, whales: 0.2, trend: 0.18, momentum: 0.12 };
  const consensusScore = Number(
    schools.reduce((acc, s) => acc + s.score * (wMap[s.id] ?? 0.2), 0).toFixed(1),
  );
  let action = scoreToSignal(consensusScore);
  if (action.includes('BUY') && sellVotes >= 3) action = 'HOLD';
  else if (action.includes('SELL') && buyVotes >= 3) action = 'HOLD';

  const base = coin?.base || sym.replace(/USDT$/, '');
  const tp = buildTradePlan(price, atr, action, levels);
  const { confidence } = blendScores(tech1h, coin?.ml_score, weights, coin?.prob_up);

  // Build coin-specific news input from snapshot headlines + live Fear & Greed
  const snapNews = snap?.news;
  const allHeadlines = snapNews?.headlines ?? [];
  const coinHeadlines = allHeadlines.filter((h) => h.coins?.includes(base));
  const usedHeadlines = coinHeadlines.length ? coinHeadlines : allHeadlines.slice(0, 6);
  const avgNewsSc = usedHeadlines.length
    ? usedHeadlines.reduce((acc, h) => acc + (h.score ?? 0), 0) / usedHeadlines.length
    : 0;
  const fngSc =
    fng.value <= 20 ? -22 : fng.value <= 35 ? -10 : fng.value >= 80 ? -12 : fng.value >= 60 ? 15 : 0;
  const newsComb = Math.max(-100, Math.min(100, Math.round((0.65 * avgNewsSc + 0.35 * fngSc) * 10) / 10));
  const newsVerdict: 'BUY' | 'SELL' | 'WAIT' = newsComb >= 15 ? 'BUY' : newsComb <= -15 ? 'SELL' : 'WAIT';
  const newsInput: NewsInput = {
    score: newsComb,
    verdict: newsVerdict,
    scope: coinHeadlines.length ? 'coin' : 'market',
    summary: snapNews?.summary
      ? `${snapNews.summary}`
      : `مؤشر الخوف والطمع الحالي ${fng.value}/100 (${fng.label_ar}).`,
    headlines: [...coinHeadlines.slice(0, 3), ...allHeadlines.filter((h) => !coinHeadlines.includes(h))].slice(0, 5),
  };

  const snapAnalysts = (snapNews as (typeof snapNews & { analysts?: NewsInput }) | null)?.analysts ?? null;
  const quantBundle = computeQuantBundle(ind1h);
  const atrPctVal = price > 0 ? (atr / price) * 100 : 1.2;
  const dataAgeSec = last?.time ? Math.floor(Date.now() / 1000) - last.time : null;
  const mm = snap?.ai_status?.metrics ?? null;
  const modelMetrics = mm
    ? {
        drift_alert: Boolean(mm.drift_alert),
        brier_score: typeof mm.brier_score === 'number' ? mm.brier_score : null,
        log_loss: typeof mm.log_loss === 'number' ? mm.log_loss : null,
      }
    : null;

  const orSol = solveOrDecision(base, schools, newsInput, {
    liveStats: snap?.ai_status?.live ?? null,
    expectedReturns: coin?.expected_returns ?? {},
    riskReward: tp.risk_reward,
    whaleAvailable: whales.available,
    probUp: coin?.prob_up ?? null,
    marketRegime: snap?.ai_status?.regime?.code ?? null,
    btcShockPct: snap?.ai_status?.regime?.btc_change_1h_pct ?? null,
    orderBook,
    analystsInfo: snapAnalysts,
    metaWeights: snap?.ai_status?.meta_learner?.learned_weights ?? null,
    entryPrice: price,
    stopLoss: tp.stop_loss,
    tp1: tp.take_profit_1,
    tp2: tp.take_profit_2,
    quoteVolume: coin?.quote_volume ?? null,
    atrPct: atrPctVal,
    quant: quantBundle,
    dataAgeSec,
    wsConnected: snap?.overview?.stats?.ws_connected ?? true,
    modelMetrics,
    isHeld: opts?.isHeld ?? false,
  });

  const finalAction = orSol.optimal_action;
  if (finalAction === 'BUY' && !action.includes('BUY')) action = 'BUY';
  else if (finalAction === 'SELL' && !action.includes('SELL')) action = 'SELL';
  else if (finalAction === 'WAIT' || finalAction === 'HOLD' || finalAction === 'AVOID' || finalAction === 'NO TRADE') {
    action = 'HOLD';
  }

  const headline =
    finalAction === 'BUY'
      ? `قرار OR v4 لـ ${base}/USDT الآن: ${action === 'STRONG_BUY' ? 'إشارة شراء قوية' : 'قرار شراء'}`
      : finalAction === 'SELL'
        ? `قرار OR v4 لـ ${base}/USDT الآن: ${action === 'STRONG_SELL' ? 'بيع قوي وحماية أرباح' : 'قرار بيع / خروج'}`
        : `قرار OR v4 لـ ${base}/USDT الآن: ${orSol.optimal_action_ar}`;

  return {
    final: {
      action: finalAction,
      action_ar: orSol.optimal_action_ar || FINAL_AR.WAIT,
      line: orSol.headline,
      backed_by: schools.filter((s) => s.verdict === finalAction).map((s) => s.name),
    },
    or_solution: orSol,
    book: orderBook,
    symbol: sym,
    base,
    price,
    change_24h: coin?.change_24h ?? null,
    quote_volume: coin?.quote_volume ?? null,
    action,
    consensus_score: orSol.net_score,
    confidence,
    prob_up: coin?.prob_up ?? null,
    expected_returns: coin?.expected_returns ?? {},
    headline,
    advice: orSol.why,
    votes: { buy: buyVotes, sell: sellVotes, wait: waitVotes, total: schools.length },
    schools,
    whales,
    fear_greed: fng,
    timeframes: tfs,
    trade_plan: tp,
    levels,
    backtest: { trades: 0, win_rate: null, total_return_pct: null },
    model_version: snap?.ai_status?.model_version ?? null,
  };
}
