/**
 * Browser-side Operations Research (OR) Multi-Objective Constrained Optimizer.
 * Exact mirror of backend/app/optimizer.py so GitHub Pages resolves school & AI contradictions
 * live for ANY of the 520 coins using empirical weights, forecast EV, conflict penalty & live news.
 */
import type { ExpertSchool, NewsHeadline, OrConstraint, OrSolution, OrSourceRow } from '../types';

const OPINION_AR: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'رأيي: شراء',
  SELL: 'رأيي: بيع',
  WAIT: 'رأيي: انتظار',
};
const ACTION_AR: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'اشتري',
  SELL: 'بيع',
  WAIT: 'انتظر',
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export interface NewsInput {
  score: number;
  verdict: 'BUY' | 'SELL' | 'WAIT';
  summary: string;
  scope?: 'coin' | 'market';
  headlines?: NewsHeadline[];
}

export function solveOrDecision(
  base: string,
  schools: ExpertSchool[],
  newsInfo: NewsInput | null | undefined,
  opts: {
    liveStats?: { ml_hit_rate?: number | null; tech_hit_rate?: number | null } | null;
    backtest?: { trades?: number | null; win_rate?: number | null } | null;
    expectedReturns?: Record<string, number | null> | null;
    riskReward?: number | null;
    whaleAvailable?: boolean;
    probUp?: number | null;
    feePct?: number;
  } = {},
): OrSolution {
  const news: NewsInput = newsInfo ?? {
    score: 0,
    verdict: 'WAIT',
    summary: 'لا توجد أخبار حية مرفقة حالياً — التحليل مبني على المدارس والـ AI.',
    headlines: [],
  };

  const sources = [
    ...schools.map((s) => ({
      id: s.id,
      name: s.name,
      role: s.role,
      verdict: s.verdict,
      opinion: OPINION_AR[s.verdict],
      score: Number(s.score ?? 0),
      summary: s.summary,
    })),
    {
      id: 'news',
      name: 'الأخبار والمزاج العام',
      role: 'تحليل أخبار السوق + الخوف والطمع',
      verdict: news.verdict,
      opinion: OPINION_AR[news.verdict],
      score: Number(news.score ?? 0),
      summary: news.summary,
    },
  ];

  const priors: Record<string, number> = {
    quant_ai: 0.28,
    smc: 0.18,
    whales: 0.18,
    trend: 0.16,
    momentum: 0.1,
    news: 0.1,
  };
  const factors: Record<string, number> = {
    quant_ai: 1,
    smc: 1,
    whales: 1,
    trend: 1,
    momentum: 1,
    news: 1,
  };
  const rationale: Record<string, string> = {
    quant_ai: 'نموذج LightGBM مُقيّم تاريخياً على آلاف الشموع',
    smc: 'هيكل السوق ومناطق السيولة والطلب/العرض',
    whales: opts.whaleAvailable ? 'تمركز الحيتان والسيولة الهجومية' : 'سيولة فورية OBV (لا يوجد عقود آجلة)',
    trend: 'توافق الاتجاه عبر 4 فريمات زمنية',
    momentum: 'مؤشرات الزخم والتشبع السعري',
    news: 'عناوين أخبار الكريبتو الحية + الخوف والطمع',
  };

  const mlHit = opts.liveStats?.ml_hit_rate;
  const techHit = opts.liveStats?.tech_hit_rate;
  if (typeof mlHit === 'number' && typeof techHit === 'number') {
    const mlBoost = clamp(0.75 + (mlHit - 0.5) * 3.0, 0.55, 1.55);
    const techBoost = clamp(0.75 + (techHit - 0.5) * 2.5, 0.6, 1.35);
    factors.quant_ai *= mlBoost;
    factors.smc *= techBoost;
    factors.trend *= techBoost;
    factors.momentum *= techBoost;
    rationale.quant_ai = `دقة الـ AI الحية ${(mlHit * 100).toFixed(1)}% (ضبط وزن إحصائي تلقائي)`;
    rationale.trend = `دقة الفني الحي ${(techHit * 100).toFixed(1)}% عبر الفريمات`;
  }

  if ((opts.backtest?.trades ?? 0) >= 4 && typeof opts.backtest?.win_rate === 'number') {
    factors.quant_ai *= clamp(0.75 + (opts.backtest.win_rate - 50) / 100, 0.65, 1.35);
  }
  if (!opts.whaleAvailable) factors.whales *= 0.45;
  if (news.scope === 'coin') {
    factors.news *= 1.35;
    rationale.news = 'أخبار مباشرة خاصة بالعملة + مؤشر الخوف والطمع';
  }

  const rawW: Record<string, number> = {};
  let totalW = 0;
  for (const k of Object.keys(priors)) {
    rawW[k] = priors[k] * factors[k];
    totalW += rawW[k];
  }
  const weights: Record<string, number> = {};
  for (const k of Object.keys(priors)) weights[k] = rawW[k] / (totalW || 1);

  let netScore = 0;
  let absMass = 0;
  let bullMass = 0;
  let bearMass = 0;
  const table: OrSourceRow[] = sources.map((s) => {
    const w = weights[s.id] ?? 0.1;
    const contrib = w * s.score;
    netScore += contrib;
    absMass += w * Math.abs(s.score);
    if (s.score > 5) bullMass += w * s.score;
    else if (s.score < -5) bearMass += w * Math.abs(s.score);
    return {
      id: s.id,
      name: s.name,
      role: s.role,
      verdict: s.verdict,
      opinion: s.opinion,
      score: Number(s.score.toFixed(1)),
      weight_pct: Number((w * 100).toFixed(1)),
      contribution: Number(contrib.toFixed(2)),
      why_weight: rationale[s.id] ?? '',
      summary: s.summary,
    };
  });
  table.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  const conflictRatio = clamp(1 - Math.abs(netScore) / (absMass + 1e-6), 0, 1);
  const conflictPct = Number((conflictRatio * 100).toFixed(1));
  const conflictLabel =
    conflictPct <= 28
      ? 'توافق قوي جداً بين المدارس'
      : conflictPct <= 52
        ? 'تباين متوسط — تم الترجيح بالأوزان الإحصائية'
        : 'تناقض حاد بين المدارس — وضع حماية رأس المال';

  let fcEdge = 0;
  const ret6 = opts.expectedReturns?.['6'];
  const ret24 = opts.expectedReturns?.['24'];
  if (typeof ret6 === 'number') fcEdge += clamp(ret6 * 4.5, -18, 18);
  if (typeof ret24 === 'number') fcEdge += clamp(ret24 * 1.8, -10, 10);
  if (typeof opts.probUp === 'number') fcEdge += clamp((opts.probUp - 0.5) * 40, -12, 12);

  const rr = opts.riskReward ?? 1.33;
  const buyVotes = sources.filter((s) => s.verdict === 'BUY').length;
  const sellVotes = sources.filter((s) => s.verdict === 'SELL').length;

  const conflictPen = conflictRatio * 26;
  const feePen = (opts.feePct ?? 0.2) * 8;
  const uBuy = netScore + fcEdge * 0.55 - conflictPen - feePen + (rr >= 1.5 ? 4 : 0);
  const uSell = -netScore - fcEdge * 0.55 - conflictPen - feePen;
  const uWait = 14 + conflictRatio * 22;

  const cConflictOk = conflictRatio <= 0.58;
  const cRrOk = rr >= 1.2;
  const cMagOk = Math.abs(netScore) >= 16;
  const cBuyNotOpp = sellVotes <= 2;
  const cSellNotOpp = buyVotes <= 2;

  const constraints: OrConstraint[] = [
    {
      id: 'conflict',
      label: 'انخفاض التناقض بين المدارس (≤ 58%)',
      passed: cConflictOk,
      detail: `مؤشر التناقض الحالي ${Math.round(conflictPct)}%`,
    },
    {
      id: 'magnitude',
      label: 'قوة الإجماع الموزون (≥ 16 نقطة)',
      passed: cMagOk,
      detail: `صافي القوة الموزون ${netScore >= 0 ? '+' : ''}${netScore.toFixed(1)}`,
    },
    {
      id: 'rr',
      label: 'نسبة العائد إلى المخاطرة (R/R ≥ 1.2)',
      passed: cRrOk,
      detail: `النسبة الحالية 1:${rr.toFixed(2)}`,
    },
    {
      id: 'opposition',
      label: 'عدم وجود أغلبية معارضة للاتجاه',
      passed: netScore >= 0 ? cBuyNotOpp : cSellNotOpp,
      detail: `${buyVotes} شراء مقابل ${sellVotes} بيع من ${sources.length} مصادر`,
    },
  ];

  const feasible: ('BUY' | 'SELL' | 'WAIT')[] = ['WAIT'];
  if (cConflictOk && cRrOk && cMagOk && cBuyNotOpp && netScore > 0) feasible.push('BUY');
  if (cConflictOk && cMagOk && cSellNotOpp && netScore < 0) feasible.push('SELL');

  const utilities = {
    BUY: Number(uBuy.toFixed(1)),
    SELL: Number(uSell.toFixed(1)),
    WAIT: Number(uWait.toFixed(1)),
  };
  const bestAction = feasible.reduce((best, a) => (utilities[a] > utilities[best] ? a : best), feasible[0]);

  const aligned = table.filter((r) => (bestAction === 'BUY' ? r.contribution > 0 : r.contribution < 0));
  const topDriver = aligned[0] ?? table[0];
  const bullPct = Number(((bullMass / (bullMass + bearMass + 1e-6)) * 100).toFixed(1));
  const bearPct = bullMass + bearMass > 0 ? Number((100 - bullPct).toFixed(1)) : 0;

  let why: string;
  if (bestAction === 'BUY') {
    why = `نموذج بحوث العمليات (OR) اختار «اشتري» كحل أمثل وحيد لـ ${base}/USDT لأن صافي المنفعة (${utilities.BUY >= 0 ? '+' : ''}${utilities.BUY}) تفوّق على الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) والبيع (${utilities.SELL >= 0 ? '+' : ''}${utilities.SELL}). تم ترجيح كفة الشراء بقيادة «${topDriver.name}» (وزن ${topDriver.weight_pct}%) بعد خصم عقوبة التناقض (${Math.round(conflictPct)}%).`;
  } else if (bestAction === 'SELL') {
    why = `نموذج بحوث العمليات (OR) اختار «بيع / تجنّب الشراء» كحل أمثل وحيد لـ ${base}/USDT لأن صافي المنفعة (${utilities.SELL >= 0 ? '+' : ''}${utilities.SELL}) تفوّق على الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) والشراء (${utilities.BUY >= 0 ? '+' : ''}${utilities.BUY}). ضغط البيع الأوضح جاء من «${topDriver.name}» (وزن ${topDriver.weight_pct}%) مع توافق البيانات والتوقعات.`;
  } else {
    const failed = constraints.filter((c) => !c.passed).map((c) => c.label);
    why = `نموذج بحوث العمليات (OR) اختار «انتظر» كحل أمثل وحيد لـ ${base}/USDT لحماية رأس المال. رغم وجود آراء متفرقة (${buyVotes} شراء / ${sellVotes} بيع)، دالة المنفعة فضّلت الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) بسبب: ${failed.length ? failed.slice(0, 2).join('، ') : 'عدم كفاية العائد الصافي بعد المخاطرة'}.`;
  }

  return {
    method: 'Operations Research — Multi-Objective Constrained Optimization',
    optimal_action: bestAction,
    optimal_action_ar: ACTION_AR[bestAction],
    headline: `الحل الأمثل الوحيد (OR) لـ ${base}/USDT: ${ACTION_AR[bestAction]}`,
    net_score: Number(netScore.toFixed(1)),
    conflict_pct: conflictPct,
    conflict_label: conflictLabel,
    bull_weight_pct: bullPct,
    bear_weight_pct: bearPct,
    utilities,
    feasible_actions: feasible,
    constraints,
    sources: table,
    top_driver: topDriver.name,
    why,
    news_headlines: (news.headlines ?? []).slice(0, 5),
  };
}
