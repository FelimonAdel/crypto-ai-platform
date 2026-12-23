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
    liveStats?: {
      ml_hit_rate?: number | null;
      tech_hit_rate?: number | null;
      combined_hit_rate?: number | null;
      evaluated?: number | null;
    } | null;
    backtest?: { trades?: number | null; win_rate?: number | null } | null;
    expectedReturns?: Record<string, number | null> | null;
    riskReward?: number | null;
    whaleAvailable?: boolean;
    probUp?: number | null;
    feePct?: number;
    marketRegime?: string | null;
    btcShockPct?: number | null;
    orderBook?: { available?: boolean; imbalance: number; sellWall: boolean; spreadPct: number; labelAr?: string } | null;
    analystsInfo?: NewsInput | null;
    metaWeights?: Record<string, number> | null;
    entryPrice?: number | null;
    tp2?: number | null;
    quoteVolume?: number | null;
    minTargetPct?: number;
    minVolumeUsd?: number;
  } = {},
): OrSolution {
  const news: NewsInput = newsInfo ?? {
    score: 0,
    verdict: 'WAIT',
    summary: 'لا توجد أخبار حية مرفقة حالياً — التحليل مبني على المدارس والـ AI.',
    headlines: [],
  };
  const analysts = opts.analystsInfo ?? null;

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
    ...(analysts
      ? [
          {
            id: 'analysts',
            name: 'المحللون والتقارير العالمية',
            role: 'BeInCrypto • NewsBTC • Bitcoinist • AMBCrypto',
            verdict: analysts.verdict,
            opinion: OPINION_AR[analysts.verdict],
            score: Number(analysts.score ?? 0),
            summary: analysts.summary,
          },
        ]
      : []),
  ];

  const basePriors: Record<string, number> = {
    quant_ai: analysts ? 0.25 : 0.28,
    smc: analysts ? 0.16 : 0.18,
    whales: analysts ? 0.16 : 0.18,
    trend: analysts ? 0.14 : 0.16,
    momentum: analysts ? 0.09 : 0.1,
    news: analysts ? 0.09 : 0.1,
    ...(analysts ? { analysts: 0.11 } : {}),
  };
  const priors: Record<string, number> = {};
  for (const k of Object.keys(basePriors)) {
    const mw = opts.metaWeights?.[k];
    priors[k] = typeof mw === 'number' && mw > 0 ? 0.4 * basePriors[k] + 0.6 * mw : basePriors[k];
  }
  const factors: Record<string, number> = {
    quant_ai: 1,
    smc: 1,
    whales: 1,
    trend: 1,
    momentum: 1,
    news: 1,
    ...(analysts ? { analysts: 1 } : {}),
  };
  const rationale: Record<string, string> = {
    quant_ai: 'نموذج AI الخماسي (LGBM + HGB + ET + MLP + LR) مُقيّم تاريخياً',
    smc: 'هيكل السوق ومناطق السيولة والطلب/العرض',
    whales: opts.whaleAvailable ? 'تمركز الحيتان والسيولة الهجومية' : 'سيولة فورية OBV (لا يوجد عقود آجلة)',
    trend: 'توافق الاتجاه عبر 4 فريمات زمنية',
    momentum: 'مؤشرات الزخم والتشبع السعري',
    news: 'عناوين أخبار الكريبتو الحية + الخوف والطمع',
    analysts: 'تقارير المحللين العالميين (تتعلّم دقتها تلقائياً)',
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
  if (analysts?.scope === 'coin' && 'analysts' in factors) {
    factors.analysts *= 1.3;
    rationale.analysts = 'تحليلات عالمية مباشرة للعملة (متعلّمة ذاتياً)';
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

  // 5) Objective Function U(a) with Market Regime calibration
  const regimeCode = (opts.marketRegime ?? '').toUpperCase();
  const volMult = regimeCode === 'HIGH_VOL' ? 1.25 : 1.0;
  const conflictPen = conflictRatio * 28.0 * volMult;
  const feePen = (opts.feePct ?? 0.2) * 8;
  const buyRegAdj = regimeCode === 'UP_TREND' ? 5.0 : regimeCode === 'DOWN_TREND' ? -8.0 : 0.0;
  const sellRegAdj = regimeCode === 'DOWN_TREND' ? 5.0 : regimeCode === 'UP_TREND' ? -5.0 : 0.0;

  const uBuy = netScore + fcEdge * 0.55 - conflictPen - feePen + buyRegAdj + (rr >= 1.5 ? 4 : 0);
  const uSell = -netScore - fcEdge * 0.55 - conflictPen - feePen + sellRegAdj;
  const uWait = 14 + conflictRatio * 24.0 * volMult;

  // 6) Hard Feasibility Constraints (including AI + Whales Veto, BTC Shock Guard, Order Book Shield & Market Regime bar)
  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  const aiV = byId.quant_ai?.verdict ?? 'WAIT';
  const whV = byId.whales?.verdict ?? 'WAIT';
  const vetoBuy = aiV === 'SELL' && whV === 'SELL';
  const vetoSell = aiV === 'BUY' && whV === 'BUY';

  const btcShockActive = typeof opts.btcShockPct === 'number' && opts.btcShockPct <= -1.4;
  const obAvail = Boolean(opts.orderBook?.available);
  const sellWallBlocked = obAvail && Boolean(opts.orderBook?.sellWall);

  const liveEval = opts.liveStats?.evaluated ?? 0;
  const liveComb = opts.liveStats?.combined_hit_rate;
  const coldStreak = typeof liveComb === 'number' && liveComb < 0.48 && liveEval >= 50;

  const feePct = opts.feePct ?? 0.2;
  const minTargetPct = opts.minTargetPct ?? 4.0;
  const minVolUsd = opts.minVolumeUsd ?? 5_000_000;
  const entryP = opts.entryPrice ?? 0;
  const tp2P = opts.tp2 ?? 0;
  let targetPct: number | null = null;
  if (entryP > 0 && tp2P > entryP) {
    targetPct = Number((((tp2P - entryP) / entryP) * 100).toFixed(2));
  } else if (typeof ret24 === 'number' && ret24 > 0) {
    targetPct = Number(ret24.toFixed(2));
  }
  const netTargetPct = targetPct !== null ? Number((targetPct - feePct).toFixed(2)) : null;
  const exp24Ok = typeof ret24 !== 'number' || ret24 >= 0.8;
  const cTargetOk = targetPct !== null && targetPct >= minTargetPct && exp24Ok;
  const cLiqOk = typeof opts.quoteVolume !== 'number' || opts.quoteVolume >= minVolUsd;

  const minRr = coldStreak ? 1.5 : 1.2;
  const minMag = coldStreak && netScore > 0 ? 30 : regimeCode === 'DOWN_TREND' && netScore > 0 ? 24 : 16;
  const conflictLimit = coldStreak ? 0.42 : regimeCode === 'HIGH_VOL' ? 0.5 : 0.58;
  const cConflictOk = conflictRatio <= conflictLimit;
  const cRrOk = rr >= minRr;
  const cMagOk = Math.abs(netScore) >= minMag;
  const cBuyNotOpp = sellVotes <= 2;
  const cSellNotOpp = buyVotes <= 2;
  const cVetoOk = netScore >= 0 ? !vetoBuy : !vetoSell;
  const cBtcOk = !btcShockActive;
  const cObOk = !sellWallBlocked;

  const constraints: OrConstraint[] = [
    {
      id: 'target_4pct',
      label: `هدف ربح متوقع لا يقل عن +${minTargetPct.toFixed(0)}% (صافي ≥ +${(minTargetPct - feePct).toFixed(1)}%)`,
      passed: netScore >= 0 ? cTargetOk : true,
      detail:
        targetPct !== null
          ? `الهدف TP2: +${targetPct.toFixed(1)}% (صافي +${netTargetPct?.toFixed(1)}%)${typeof ret24 === 'number' ? ` • توقع AI 24س: ${ret24 >= 0 ? '+' : ''}${ret24.toFixed(1)}%` : ''}`
          : 'لا يوجد هدف صعود +4% واضح على الجراف حالياً',
    },
    {
      id: 'liquidity',
      label: `سيولة عالية آمنة (≥ $${(minVolUsd / 1_000_000).toFixed(0)}M يومياً)`,
      passed: cLiqOk,
      detail:
        typeof opts.quoteVolume === 'number'
          ? `حجم 24س: $${(opts.quoteVolume / 1_000_000).toFixed(1)}M`
          : 'سيولة غير محددة',
    },
    {
      id: 'conflict',
      label: `انخفاض التناقض بين المدارس (≤ ${Math.round(conflictLimit * 100)}%)`,
      passed: cConflictOk,
      detail: `مؤشر التناقض الحالي ${Math.round(conflictPct)}%`,
    },
    {
      id: 'magnitude',
      label: `قوة الإجماع الموزون (≥ ${minMag} نقطة)`,
      passed: cMagOk,
      detail: `صافي القوة الموزون ${netScore >= 0 ? '+' : ''}${netScore.toFixed(1)}${coldStreak ? ' (وضع حماية الدقة التلقائي مفعّل)' : ''}`,
    },
    {
      id: 'veto',
      label: 'فيتو الأمان (الـ AI والحيتان لا يعارضان معاً)',
      passed: cVetoOk,
      detail: `الـ AI: ${OPINION_AR[aiV]} • الحيتان: ${OPINION_AR[whV]}`,
    },
    {
      id: 'btc_shock',
      label: 'حارس صدمات البيتكوين (لا يوجد هبوط عنيف مفاجئ)',
      passed: cBtcOk,
      detail:
        typeof opts.btcShockPct === 'number'
          ? `تغيّر BTC خلال ساعة: ${opts.btcShockPct >= 0 ? '+' : ''}${opts.btcShockPct.toFixed(2)}%${btcShockActive ? ' — احفظ فلوسك في USDT' : ''}`
          : 'لا توجد صدمة هبوط مفاجئة في البيتكوين',
    },
    ...(obAvail
      ? [
          {
            id: 'order_book',
            label: 'درع دفتر الأوامر (عدم وجود جدار بيع ضخم)',
            passed: cObOk,
            detail: `نسبة طلبات الشراء ${Math.round((opts.orderBook?.imbalance ?? 0.5) * 100)}% • السبريد ${(opts.orderBook?.spreadPct ?? 0).toFixed(2)}% — ${opts.orderBook?.labelAr ?? ''}`,
          } as OrConstraint,
        ]
      : []),
    {
      id: 'rr',
      label: `نسبة العائد إلى المخاطرة (R/R ≥ ${minRr.toFixed(1)})`,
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
  if (cConflictOk && cRrOk && cMagOk && cBuyNotOpp && !vetoBuy && cBtcOk && cObOk && cTargetOk && cLiqOk && netScore > 0) {
    feasible.push('BUY');
  }
  if (cConflictOk && cMagOk && cSellNotOpp && !vetoSell && netScore < 0) feasible.push('SELL');

  const utilities = {
    BUY: Number(uBuy.toFixed(1)),
    SELL: Number(uSell.toFixed(1)),
    WAIT: Number(uWait.toFixed(1)),
  };
  const bestAction = feasible.reduce((best, a) => (utilities[a] > utilities[best] ? a : best), feasible[0]);

  // Strict Confluence Grade (S+ / A / B / C) & Conviction % (honestly capped at 95%)
  const agreeCount = sources.filter((s) => s.verdict === bestAction).length;
  const opposeCount = sources.filter(
    (s) => (bestAction === 'BUY' && s.verdict === 'SELL') || (bestAction === 'SELL' && s.verdict === 'BUY'),
  ).length;
  let grade: 'S+' | 'A' | 'B' | 'C';
  let gradeLabel: string;
  let convictionPct: number;
  if (bestAction === 'WAIT') {
    grade = 'C';
    gradeLabel = 'انتظار آمن (حماية رأس المال)';
    convictionPct = Number(clamp(35 + conflictRatio * 35, 20, 72).toFixed(1));
  } else {
    const rawConv =
      (agreeCount / Math.max(sources.length, 1)) * 38 +
      (1 - conflictRatio) * 32 +
      clamp(Math.abs(netScore) / 60, 0, 1) * 18 +
      (rr >= 1.6 ? 7 : rr >= 1.3 ? 4 : 0);
    convictionPct = Number(clamp(rawConv, 15, 95).toFixed(1));
    if (agreeCount >= 5 && opposeCount === 0 && conflictPct <= 22 && Math.abs(netScore) >= 32 && rr >= 1.5) {
      grade = 'S+';
      gradeLabel = 'تأكيد فائق نادر (أعلى درجة إجماع)';
    } else if (agreeCount >= 4 && opposeCount <= 1 && conflictPct <= 36) {
      grade = 'A';
      gradeLabel = 'إشارة قوية ومؤكدة';
    } else {
      grade = 'B';
      gradeLabel = 'إشارة متوسطة (التزم بحجم أصغر)';
    }
  }

  const aligned = table.filter((r) => (bestAction === 'BUY' ? r.contribution > 0 : r.contribution < 0));
  const topDriver = aligned[0] ?? table[0];
  const bullPct = Number(((bullMass / (bullMass + bearMass + 1e-6)) * 100).toFixed(1));
  const bearPct = bullMass + bearMass > 0 ? Number((100 - bullPct).toFixed(1)) : 0;

  // Explicit Arabic reasons explaining WHY this coin passed or failed
  const nominationReasons: string[] = [];
  if (bestAction === 'BUY') {
    if (targetPct !== null && netTargetPct !== null) {
      nominationReasons.push(`هدف ربح TP2 متوقع +${targetPct.toFixed(1)}% (صافي +${netTargetPct.toFixed(1)}% بعد عمولة Binance) مع R/R 1:${rr.toFixed(2)}.`);
    }
    nominationReasons.push(`إجماع ${agreeCount} من ${sources.length} مصادر بدرجة [${grade}] وتناقض منخفض (${Math.round(conflictPct)}%).`);
    nominationReasons.push(`أقوى داعم: «${topDriver.name}» (وزن ${topDriver.weight_pct}%، مساهمة ${topDriver.contribution >= 0 ? '+' : ''}${topDriver.contribution}).`);
    if (typeof opts.probUp === 'number') {
      nominationReasons.push(`احتمال الصعود الإحصائي من الـ AI: ${Math.round(opts.probUp * 100)}% بدون فيتو من الحيتان.`);
    }
    if (typeof opts.quoteVolume === 'number') {
      nominationReasons.push(`سيولة عالية آمنة: $${(opts.quoteVolume / 1_000_000).toFixed(1)}M حجم تداول يومي.`);
    }
  } else if (bestAction === 'SELL') {
    nominationReasons.push(`إجماع بيعي من ${agreeCount}/${sources.length} مصادر لحماية الأرباح أو تجنّب الهبوط.`);
    nominationReasons.push(`أقوى ضغط بيعي من: «${topDriver.name}» (وزن ${topDriver.weight_pct}%).`);
  } else {
    for (const c of constraints) {
      if (!c.passed) nominationReasons.push(`مرفوضة بسبب: ${c.label} (${c.detail}).`);
    }
    if (!nominationReasons.length) {
      nominationReasons.push('صافي المنفعة الإحصائية أقل من هامش أمان الانتظار.');
    }
  }

  let why: string;
  if (bestAction === 'BUY') {
    why = `نموذج بحوث العمليات (OR) اختار «اشتري» بدرجة إجماع [${grade}] (${Math.round(convictionPct)}%) كحل أمثل وحيد لـ ${base}/USDT. صافي المنفعة (${utilities.BUY >= 0 ? '+' : ''}${utilities.BUY}) تفوّق على الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) والبيع (${utilities.SELL >= 0 ? '+' : ''}${utilities.SELL}) بقيادة «${topDriver.name}» (وزن ${topDriver.weight_pct}%) بعد اجتياز جميع قيود الأمان وشرط الهدف +4%.`;
  } else if (bestAction === 'SELL') {
    why = `نموذج بحوث العمليات (OR) اختار «بيع / تجنّب الشراء» بدرجة إجماع [${grade}] (${Math.round(convictionPct)}%) كحل أمثل وحيد لـ ${base}/USDT. صافي المنفعة (${utilities.SELL >= 0 ? '+' : ''}${utilities.SELL}) تفوّق على الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) والشراء (${utilities.BUY >= 0 ? '+' : ''}${utilities.BUY}) بضغط أوضح من «${topDriver.name}» (وزن ${topDriver.weight_pct}%).`;
  } else {
    const failed = constraints.filter((c) => !c.passed).map((c) => c.label);
    why = `نموذج بحوث العمليات (OR) اختار «انتظر» كحل أمثل وحيد لـ ${base}/USDT لحماية رأس المال. رغم وجود آراء متفرقة (${buyVotes} شراء / ${sellVotes} بيع)، دالة المنفعة فضّلت الانتظار (${utilities.WAIT >= 0 ? '+' : ''}${utilities.WAIT}) بسبب: ${failed.length ? failed.slice(0, 2).join('، ') : 'عدم كفاية العائد الصافي المتوقع بعد المخاطرة'}.`;
  }

  return {
    method: 'Operations Research — Multi-Objective Constrained Optimization v3 (+4% Swing Gate)',
    optimal_action: bestAction,
    optimal_action_ar: ACTION_AR[bestAction],
    grade,
    grade_label: gradeLabel,
    conviction_pct: convictionPct,
    agree_count: agreeCount,
    total_sources: sources.length,
    headline: `الحل الأمثل الوحيد (OR) لـ ${base}/USDT: ${ACTION_AR[bestAction]} [${grade}]`,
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
    nomination_reasons: nominationReasons.slice(0, 5),
    target_pct: targetPct,
    net_target_pct: netTargetPct,
    min_target_pct: minTargetPct,
    news_headlines: (news.headlines ?? []).slice(0, 5),
  };
}
