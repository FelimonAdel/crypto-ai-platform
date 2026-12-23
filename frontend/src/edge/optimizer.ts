/**
 * OR v4 QUANT ENGINE — Exact TypeScript mirror of backend/app/optimizer.py.
 * Dynamic ATR/Volatility/Cost-adjusted targets (NO hardcoded +4%!), separated Signal/Data/Risk/Probability scores,
 * Safe Mode & Independent Verification Gate, strict 6-action output (BUY / SELL / HOLD / WAIT / AVOID / NO TRADE),
 * and 12-question plain Egyptian Arabic decision summary.
 */
import type {
  ExpertSchool,
  NewsHeadline,
  OrAction,
  OrConstraint,
  OrSolution,
  OrSourceRow,
} from '../types';
import type { QuantBundle } from './quant';

const OPINION_AR: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'رأيي: شراء',
  SELL: 'رأيي: بيع',
  WAIT: 'رأيي: انتظار',
};
const ACTION_AR: Record<OrAction, string> = {
  BUY: 'اشتري',
  SELL: 'بيع',
  HOLD: 'احتفظ',
  WAIT: 'انتظر',
  AVOID: 'تجنّب العملة',
  'NO TRADE': 'لا تتداول (حماية)',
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
    slippagePct?: number;
    marketRegime?: string | null;
    btcShockPct?: number | null;
    orderBook?: { available?: boolean; imbalance: number; sellWall: boolean; spreadPct: number; labelAr?: string } | null;
    analystsInfo?: NewsInput | null;
    metaWeights?: Record<string, number> | null;
    entryPrice?: number | null;
    stopLoss?: number | null;
    tp1?: number | null;
    tp2?: number | null;
    quoteVolume?: number | null;
    atrPct?: number | null;
    quant?: QuantBundle | null;
    isHeld?: boolean;
    dataAgeSec?: number | null;
    wsConnected?: boolean;
    modelMetrics?: { drift_alert?: boolean | null; brier_score?: number | null; log_loss?: number | null } | null;
    maxRiskPctAccount?: number;
    minVolumeUsd?: number;
    // Legacy unused fixed target kept optional for call-site compatibility
    minTargetPct?: number;
  } = {},
): OrSolution {
  const feePct = opts.feePct ?? 0.2;
  const slippagePct = opts.slippagePct ?? 0.1;
  const rtCostPct = Number((feePct + slippagePct).toFixed(3));
  const minVolUsd = opts.minVolumeUsd ?? 5_000_000;
  const maxRiskPctAccount = opts.maxRiskPctAccount ?? 1.0;

  const news: NewsInput = newsInfo ?? {
    score: 0,
    verdict: 'WAIT',
    summary: 'لا توجد أخبار حية مرفقة حالياً.',
    headlines: [],
  };
  const analysts = opts.analystsInfo ?? null;
  const q = opts.quant ?? null;
  const ob = opts.orderBook ?? null;
  const mm = opts.modelMetrics ?? null;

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
    quant_ai: 'نموذج AI الخماسي المعايَر (LGBM + HGB + ET + MLP + LR)',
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
    factors.quant_ai *= clamp(0.75 + (mlHit - 0.5) * 3.0, 0.5, 1.5);
    const techBoost = clamp(0.75 + (techHit - 0.5) * 2.5, 0.55, 1.35);
    factors.smc *= techBoost;
    factors.trend *= techBoost;
    factors.momentum *= techBoost;
    rationale.quant_ai = `دقة الـ AI الحية ${(mlHit * 100).toFixed(1)}% (وزن معدّل إحصائياً)`;
    rationale.trend = `دقة الفني الحي ${(techHit * 100).toFixed(1)}% عبر الفريمات`;
  }
  if ((opts.backtest?.trades ?? 0) >= 4 && typeof opts.backtest?.win_rate === 'number') {
    factors.quant_ai *= clamp(0.75 + (opts.backtest.win_rate - 50) / 100, 0.65, 1.35);
  }
  if (!opts.whaleAvailable) factors.whales *= 0.45;
  if (news.scope === 'coin') {
    factors.news *= 1.35;
    rationale.news = 'أخبار مباشرة خاصة بالعملة + الخوف والطمع';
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

  let quantBonus = 0;
  if (q?.ichimoku.available) {
    quantBonus += q.ichimoku.position === 'ABOVE_CLOUD' ? 4 : q.ichimoku.position === 'BELOW_CLOUD' ? -4 : 0;
  }
  if (q?.anchoredVwap.available) quantBonus += q.anchoredVwap.above ? 3 : -3;
  if (q?.cvd.available) {
    quantBonus += q.cvd.bias === 'BUY_PRESSURE' ? 3 : q.cvd.bias === 'SELL_PRESSURE' ? -3 : 0;
  }
  if (q?.structure.available) {
    quantBonus += q.structure.state === 'BULLISH_HH_HL' ? 4 : q.structure.state === 'BEARISH_LH_LL' ? -4 : 0;
  }
  quantBonus = clamp(quantBonus, -10, 10);
  netScore = clamp(netScore + quantBonus * 0.6, -100, 100);

  const conflictRatio = clamp(1 - Math.abs(netScore) / (absMass + 1e-6), 0, 1);
  const conflictPct = Number((conflictRatio * 100).toFixed(1));
  const conflictLabel =
    conflictPct <= 28
      ? 'توافق قوي جداً بين المصادر'
      : conflictPct <= 52
        ? 'تباين متوسط — تم الترجيح بالأوزان الإحصائية'
        : 'تناقض حاد بين المصادر — حماية رأس المال';

  let fcEdge = 0;
  const ret6 = opts.expectedReturns?.['6'];
  const ret24 = opts.expectedReturns?.['24'];
  if (typeof ret6 === 'number') fcEdge += clamp(ret6 * 4.5, -18, 18);
  if (typeof ret24 === 'number') fcEdge += clamp(ret24 * 1.8, -10, 10);
  if (typeof opts.probUp === 'number') fcEdge += clamp((opts.probUp - 0.5) * 40, -12, 12);

  const entryP = opts.entryPrice ?? 0;
  const slP = opts.stopLoss ?? 0;
  const tp1P = opts.tp1 ?? 0;
  const tp2P = opts.tp2 ?? 0;
  const effAtrPct =
    typeof opts.atrPct === 'number' && opts.atrPct > 0
      ? opts.atrPct
      : typeof q?.volRegime.atrPct === 'number'
        ? q.volRegime.atrPct
        : 1.2;
  const dynMinNetPct = Number(clamp(Math.max(rtCostPct * 3.0, effAtrPct * 1.6), 0.9, 6.0).toFixed(2));
  const dynMinGrossPct = Number((dynMinNetPct + rtCostPct).toFixed(2));

  let targetPct: number | null = null;
  if (entryP > 0 && tp2P > entryP) targetPct = Number((((tp2P - entryP) / entryP) * 100).toFixed(2));
  else if (typeof ret24 === 'number' && ret24 > 0) targetPct = Number(ret24.toFixed(2));
  const netTargetPct = targetPct !== null ? Number((targetPct - rtCostPct).toFixed(2)) : null;
  const stopPct = entryP > 0 && slP > 0 ? Number(((Math.abs(entryP - slP) / entryP) * 100).toFixed(2)) : Number((effAtrPct * 1.5).toFixed(2));
  const rrGross =
    opts.riskReward ??
    (entryP > 0 && slP > 0 ? Math.abs(tp1P - entryP) / Math.max(Math.abs(entryP - slP), 1e-12) : 1.0);
  const rrNet =
    entryP > 0 && tp1P > 0
      ? Number((Math.max(0, (Math.abs(tp1P - entryP) / entryP) * 100 - rtCostPct) / Math.max(stopPct + rtCostPct, 0.1)).toFixed(2))
      : Number(Math.max(0, rrGross - 0.15).toFixed(2));

  // Separate 4 independent metrics
  let dataQ = 100;
  const stale = typeof opts.dataAgeSec === 'number' && opts.dataAgeSec > 3600;
  if (stale) dataQ -= 45;
  if (opts.wsConnected === false) dataQ -= 15;
  if (!opts.whaleAvailable) dataQ -= 8;
  if (!ob?.available) dataQ -= 8;
  if (!q?.ichimoku.available) dataQ -= 12;
  if (typeof opts.quoteVolume !== 'number') dataQ -= 10;
  const dataQualityScore = Number(clamp(dataQ, 0, 100).toFixed(1));

  const volCode = q?.volRegime.code ?? 'NORMAL';
  const regimeCode = (opts.marketRegime ?? '').toUpperCase();
  const spreadPct = ob?.spreadPct ?? 0;
  const spreadBad = Boolean(ob?.available) && spreadPct > 0.35;
  const sellWall = Boolean(ob?.available) && Boolean(ob?.sellWall);
  const btcShock = typeof opts.btcShockPct === 'number' && opts.btcShockPct <= -1.4;
  const modelDrift = Boolean(mm?.drift_alert);

  let riskSc = 30;
  if (volCode === 'EXTREME') riskSc += 45;
  else if (volCode === 'HIGH') riskSc += 22;
  else if (volCode === 'LOW') riskSc -= 5;
  if (regimeCode === 'DOWN_TREND') riskSc += 18;
  if (btcShock) riskSc += 30;
  if (q?.trapGuard.blocked) riskSc += 28;
  if (spreadBad) riskSc += 20;
  if (sellWall) riskSc += 12;
  if (typeof opts.quoteVolume === 'number' && opts.quoteVolume < minVolUsd) riskSc += 25;
  if (conflictPct > 55) riskSc += 12;
  const riskScore = Number(clamp(riskSc, 5, 100).toFixed(1));

  const liveEval = opts.liveStats?.evaluated ?? 0;
  const liveComb = opts.liveStats?.combined_hit_rate;
  const coldStreak = typeof liveComb === 'number' && liveComb < 0.48 && liveEval >= 50;
  const brier = mm?.brier_score ?? null;
  const calibOk =
    typeof opts.probUp === 'number' &&
    liveEval >= 100 &&
    !modelDrift &&
    (brier === null || brier <= 0.255);
  const estimatedProbSuccess = calibOk && typeof opts.probUp === 'number' ? Number(clamp(opts.probUp, 0.05, 0.9).toFixed(3)) : null;
  const probStatusAr = calibOk
    ? `احتمال معايَر تجريبياً (عينة ${liveEval} — ليس ضماناً)`
    : 'لا يمكن تقدير الاحتمال بصورة موثوقة (العينة أو المعايرة غير كافية)';

  const buyVotes = sources.filter((s) => s.verdict === 'BUY').length;
  const sellVotes = sources.filter((s) => s.verdict === 'SELL').length;
  const volMult = volCode === 'EXTREME' ? 1.35 : volCode === 'HIGH' ? 1.15 : 1.0;
  const conflictPen = conflictRatio * 28.0 * volMult;
  const costPen = rtCostPct * 9.0;
  const buyRegAdj = regimeCode === 'UP_TREND' ? 5.0 : regimeCode === 'DOWN_TREND' ? -9.0 : 0.0;
  const sellRegAdj = regimeCode === 'DOWN_TREND' ? 5.0 : regimeCode === 'UP_TREND' ? -5.0 : 0.0;

  const uBuy = netScore + fcEdge * 0.55 - conflictPen - costPen + buyRegAdj + (rrNet >= 1.4 ? 4 : 0);
  const uSell = -netScore - fcEdge * 0.55 - conflictPen - costPen + sellRegAdj;
  const uWait = 14 + conflictRatio * 24.0 * volMult;

  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  const aiV = byId.quant_ai?.verdict ?? 'WAIT';
  const whV = byId.whales?.verdict ?? 'WAIT';
  const vetoBuy = aiV === 'SELL' && whV === 'SELL';
  const vetoSell = aiV === 'BUY' && whV === 'BUY';

  const minRr = coldStreak ? 1.45 : 1.2;
  const minMag = coldStreak && netScore > 0 ? 28 : regimeCode === 'DOWN_TREND' && netScore > 0 ? 24 : 16;
  const conflictLimit = coldStreak ? 0.42 : volCode === 'HIGH' ? 0.48 : 0.56;

  const cDataOk = dataQualityScore >= 55 && !stale;
  const cSafeOk = volCode !== 'EXTREME' && !btcShock && !modelDrift && !spreadBad;
  const cTrapOk = !q?.trapGuard.blocked;
  const cLiqOk = typeof opts.quoteVolume !== 'number' || opts.quoteVolume >= minVolUsd;
  const cEdgeOk = netTargetPct !== null && netTargetPct >= dynMinNetPct;
  const cConflictOk = conflictRatio <= conflictLimit;
  const cRrOk = rrNet >= minRr;
  const cMagOk = Math.abs(netScore) >= minMag;
  const cBuyNotOpp = sellVotes <= 2;
  const cSellNotOpp = buyVotes <= 2;
  const cVetoOk = netScore >= 0 ? !vetoBuy : !vetoSell;
  const cObOk = !sellWall;

  const constraints: OrConstraint[] = [
    {
      id: 'data_quality',
      label: 'سلامة وحداثة البيانات (≥ 55/100)',
      passed: cDataOk,
      detail: `جودة البيانات: ${Math.round(dataQualityScore)}/100${stale ? ' (بيانات قديمة)' : ''}`,
    },
    {
      id: 'safe_mode',
      label: 'صمام الأمان العام (تذبذب/صدمة BTC/سبريد/انجراف نموذج)',
      passed: cSafeOk,
      detail: `تذبذب: ${volCode} • سبريد: ${spreadPct.toFixed(2)}%${btcShock ? ' • صدمة BTC' : ''}${modelDrift ? ' • انجراف موديل' : ''}`,
    },
    {
      id: 'trap_guard',
      label: 'مانع المطاردة والاختراق الكاذب وPump & Dump',
      passed: netScore >= 0 ? cTrapOk : true,
      detail: q?.trapGuard.flags.length ? q.trapGuard.flags.join('؛ ') : 'لا توجد مطاردة سعرية أو ذيل رفض خطر',
    },
    {
      id: 'dynamic_edge',
      label: `عائد ديناميكي صافي بعد الرسوم والانزلاق (≥ +${dynMinNetPct.toFixed(2)}%)`,
      passed: netScore >= 0 ? cEdgeOk : true,
      detail:
        targetPct !== null && netTargetPct !== null
          ? `الهدف TP2: +${targetPct.toFixed(2)}% | الصافي بعد ${rtCostPct.toFixed(2)}% تكلفة: +${netTargetPct.toFixed(2)}% (مطلوب ≥ +${dynMinNetPct.toFixed(2)}%)`
          : `لا يوجد هدف يتجاوز التكلفة الديناميكية (+${dynMinGrossPct.toFixed(2)}%)`,
    },
    {
      id: 'liquidity',
      label: `سيولة كافية لتنفيذ آمن (≥ $${(minVolUsd / 1_000_000).toFixed(0)}M يومياً)`,
      passed: cLiqOk,
      detail:
        typeof opts.quoteVolume === 'number'
          ? `حجم 24س: $${(opts.quoteVolume / 1_000_000).toFixed(1)}M`
          : 'سيولة غير محددة',
    },
    {
      id: 'conflict',
      label: `انخفاض التناقض بين المصادر (≤ ${Math.round(conflictLimit * 100)}%)`,
      passed: cConflictOk,
      detail: `مؤشر التناقض الحالي ${Math.round(conflictPct)}%`,
    },
    {
      id: 'magnitude',
      label: `قوة الإجماع الموزون (≥ ${minMag} نقطة)`,
      passed: cMagOk,
      detail: `صافي القوة الموزون ${netScore >= 0 ? '+' : ''}${netScore.toFixed(1)}${coldStreak ? ' (وضع حماية الدقة مفعّل)' : ''}`,
    },
    {
      id: 'veto',
      label: 'فيتو الأمان (الـ AI والحيتان لا يعارضان معاً)',
      passed: cVetoOk,
      detail: `الـ AI: ${OPINION_AR[aiV]} • الحيتان: ${OPINION_AR[whV]}`,
    },
    {
      id: 'rr_net',
      label: `نسبة العائد/المخاطرة الصافية بعد التكلفة (≥ ${minRr.toFixed(2)})`,
      passed: netScore >= 0 ? cRrOk : true,
      detail: `R/R صافي 1:${rrNet.toFixed(2)} (إجمالي 1:${rrGross.toFixed(2)})`,
    },
    {
      id: 'opposition',
      label: 'عدم وجود أغلبية معارضة للاتجاه',
      passed: netScore >= 0 ? cBuyNotOpp : cSellNotOpp,
      detail: `${buyVotes} شراء مقابل ${sellVotes} بيع من ${sources.length} مصادر`,
    },
    ...(ob?.available
      ? [
          {
            id: 'order_book',
            label: 'درع دفتر الأوامر (عدم وجود جدار بيع ضخم)',
            passed: cObOk,
            detail: `طلبات الشراء ${Math.round(ob.imbalance * 100)}% • السبريد ${spreadPct.toFixed(2)}%`,
          } as OrConstraint,
        ]
      : []),
  ];

  const safeModeTriggered = !(cDataOk && cSafeOk);
  const feasible: ('BUY' | 'SELL' | 'WAIT')[] = ['WAIT'];
  if (
    !safeModeTriggered &&
    cTrapOk &&
    cLiqOk &&
    cEdgeOk &&
    cConflictOk &&
    cRrOk &&
    cMagOk &&
    cBuyNotOpp &&
    !vetoBuy &&
    cObOk &&
    netScore > 0
  ) {
    feasible.push('BUY');
  }
  if (!safeModeTriggered && cConflictOk && cMagOk && cSellNotOpp && !vetoSell && netScore < 0) {
    feasible.push('SELL');
  }

  const utilities = {
    BUY: Number(uBuy.toFixed(1)),
    SELL: Number(uSell.toFixed(1)),
    WAIT: Number(uWait.toFixed(1)),
  };
  const bestBase = feasible.reduce((best, a) => (utilities[a] > utilities[best] ? a : best), feasible[0]);

  let bestAction: OrAction = bestBase;
  if (safeModeTriggered) bestAction = 'NO TRADE';
  else if (bestBase === 'WAIT' && (q?.trapGuard.blocked || !cLiqOk)) bestAction = 'AVOID';
  else if (bestBase === 'WAIT' && opts.isHeld) bestAction = 'HOLD';

  const agreeCount = sources.filter((s) => s.verdict === bestBase).length;
  const opposeCount = sources.filter(
    (s) => (bestBase === 'BUY' && s.verdict === 'SELL') || (bestBase === 'SELL' && s.verdict === 'BUY'),
  ).length;
  let grade: 'S+' | 'A' | 'B' | 'C';
  let gradeLabel: string;
  let signalQuality: number;
  if (bestAction !== 'BUY' && bestAction !== 'SELL') {
    grade = 'C';
    gradeLabel = ACTION_AR[bestAction];
    signalQuality = Number(clamp(30 + (1 - conflictRatio) * 20 + (dataQualityScore - 50) * 0.2, 10, 62).toFixed(1));
  } else {
    const rawQ =
      (agreeCount / Math.max(sources.length, 1)) * 38 +
      (1 - conflictRatio) * 30 +
      clamp(Math.abs(netScore) / 60, 0, 1) * 17 +
      (rrNet >= 1.6 ? 10 : rrNet >= 1.3 ? 5 : 0) +
      (dataQualityScore >= 85 ? 5 : 0);
    signalQuality = Number(clamp(rawQ, 15, 95).toFixed(1));
    if (agreeCount >= 5 && opposeCount === 0 && conflictPct <= 22 && Math.abs(netScore) >= 32 && rrNet >= 1.5 && dataQualityScore >= 80) {
      grade = 'S+';
      gradeLabel = 'توافق فائق نادر';
    } else if (agreeCount >= 4 && opposeCount <= 1 && conflictPct <= 36) {
      grade = 'A';
      gradeLabel = 'إشارة قوية ومؤهلة';
    } else {
      grade = 'B';
      gradeLabel = 'إشارة متوسطة (حجم أصغر)';
    }
  }

  const aligned = table.filter((r) => (bestAction === 'BUY' ? r.contribution > 0 : r.contribution < 0));
  const topDriver = aligned[0] ?? table[0];
  const bullPct = Number(((bullMass / (bullMass + bearMass + 1e-6)) * 100).toFixed(1));
  const bearPct = bullMass + bearMass > 0 ? Number((100 - bullPct).toFixed(1)) : 0;

  const nominationReasons: string[] = [];
  if (bestAction === 'BUY') {
    if (targetPct !== null && netTargetPct !== null) {
      nominationReasons.push(`هدف ديناميكي TP2: +${targetPct.toFixed(2)}% (صافي +${netTargetPct.toFixed(2)}% بعد تكلفة ${rtCostPct.toFixed(2)}%) وR/R صافي 1:${rrNet.toFixed(2)}.`);
    }
    nominationReasons.push(`إجماع ${agreeCount}/${sources.length} مصادر بدرجة [${grade}] وتناقض منخفض (${Math.round(conflictPct)}%) وجودة إشارة ${Math.round(signalQuality)}/100.`);
    nominationReasons.push(`أقوى داعم: «${topDriver.name}» (وزن ${topDriver.weight_pct}%، مساهمة ${topDriver.contribution >= 0 ? '+' : ''}${topDriver.contribution}).`);
    if (q?.volumeProfile.available && q.volumeProfile.poc) {
      nominationReasons.push(`Volume Profile: السعر ${q.volumeProfile.position} (POC ≈ ${q.volumeProfile.poc.toPrecision(5)}).`);
    }
    if (typeof opts.quoteVolume === 'number') {
      nominationReasons.push(`سيولة يومية آمنة: $${(opts.quoteVolume / 1_000_000).toFixed(1)}M بدون إشارات فخ سعري.`);
    }
  } else if (bestAction === 'SELL') {
    nominationReasons.push(`إجماع بيعي من ${agreeCount}/${sources.length} مصادر لحماية الأرباح أو تقليل الخسارة.`);
    nominationReasons.push(`أقوى ضغط بيعي من: «${topDriver.name}» (وزن ${topDriver.weight_pct}%).`);
  } else {
    for (const c of constraints) {
      if (!c.passed) nominationReasons.push(`مرفوضة بسبب: ${c.label} (${c.detail}).`);
    }
    if (!nominationReasons.length) {
      nominationReasons.push('العائد المتوقع بعد التكلفة لا يتفوق على أمان الانتظار.');
    }
  }

  const maxEntry = entryP > 0 ? Number((entryP * (1 + Math.min(0.008, effAtrPct / 200))).toPrecision(8)) : null;
  const allocPct = Number(clamp((maxRiskPctAccount / Math.max(stopPct + rtCostPct, 0.5)) * 100, 2, 25).toFixed(1));
  const failureRisks: string[] = [];
  if (coldStreak && typeof liveComb === 'number') failureRisks.push(`الدقة الحية الحالية (${(liveComb * 100).toFixed(1)}%) تحت 48%.`);
  if (q?.trapGuard.flags.length) failureRisks.push(...q.trapGuard.flags.slice(0, 2));
  if (conflictPct > 30) failureRisks.push(`وجود تباين ${Math.round(conflictPct)}% بين المصادر.`);
  if (regimeCode === 'DOWN_TREND') failureRisks.push('الاتجاه العام للبيتكوين هابط حالياً.');
  if (!failureRisks.length) failureRisks.push('أي هبوط مفاجئ في البيتكوين أو خبر تنظيمي عاجل قد يلغي الفرضية.');

  const plainAnswers = {
    buy_or_wait: bestAction === 'BUY' || bestAction === 'SELL' ? `${ACTION_AR[bestAction]} دلوقتي` : `${ACTION_AR[bestAction]} — متستعجلش`,
    which_coin: bestAction === 'BUY' || bestAction === 'SELL' || bestAction === 'HOLD' ? `${base}/USDT` : `USDT (الاحتفاظ بالسيولة أفضل من ${base})`,
    entry: entryP > 0 ? entryP : null,
    max_entry: maxEntry,
    allocation_pct: bestAction === 'BUY' ? allocPct : 0,
    take_profit: tp2P > 0 ? tp2P : null,
    invalidate_at: slP > 0 ? slP : null,
    exit_protect: 'اخرج فوراً إذا كسرت الشمعة وقف الخسارة أو هبط BTC بأكثر من 1.4% في ساعة.',
    potential_profit_pct: netTargetPct,
    potential_loss_pct: Number((-(stopPct + rtCostPct)).toFixed(2)),
    why_better: nominationReasons[0] ?? 'أفضل موازنة بين العائد الصافي والمخاطرة حالياً.',
    what_could_go_wrong: failureRisks.join(' '),
  };

  let why: string;
  if (bestAction === 'BUY') {
    why = `محرك OR v4 اختار «اشتري» بدرجة [${grade}] (جودة الإشارة ${Math.round(signalQuality)}/100) لـ ${base}/USDT بهدف ديناميكي صافي +${netTargetPct?.toFixed(2)}% بعد تكلفة ${rtCostPct.toFixed(2)}%. ${probStatusAr}.`;
  } else if (bestAction === 'SELL') {
    why = `محرك OR v4 اختار «بيع» بدرجة [${grade}] (جودة الإشارة ${Math.round(signalQuality)}/100) لـ ${base}/USDT بضغط من «${topDriver.name}» لحماية رأس المال.`;
  } else if (bestAction === 'NO TRADE') {
    why = `تم تفعيل Safe Mode / لا تتداول على ${base}/USDT بسبب خطر سوقي أو ضعف حداثة/جودة البيانات أو انجراف النموذج.`;
  } else if (bestAction === 'AVOID') {
    why = `تجنّب ${base}/USDT حالياً: رصد مانع المطاردة/الاختراق الكاذب أو سيولة ضعيفة لا تسمح بتنفيذ آمن.`;
  } else {
    const failed = constraints.filter((c) => !c.passed).map((c) => c.label);
    why = `محرك OR v4 اختار «${ACTION_AR[bestAction]}» لـ ${base}/USDT لحماية رأس المال. السبب: ${failed.length ? failed.slice(0, 2).join('، ') : 'العائد الصافي بعد التكلفة غير كافٍ'}.`;
  }

  return {
    method: 'OR v4 QUANT ENGINE — Dynamic ATR/Cost-Adjusted Optimization',
    strategy_version: 'OR-v4.0',
    optimal_action: bestAction,
    optimal_action_ar: ACTION_AR[bestAction],
    grade,
    grade_label: gradeLabel,
    signal_quality_score: signalQuality,
    data_quality_score: dataQualityScore,
    risk_score: riskScore,
    estimated_prob_success: estimatedProbSuccess,
    prob_status_ar: probStatusAr,
    conviction_pct: signalQuality,
    agree_count: agreeCount,
    total_sources: sources.length,
    headline: `قرار OR v4 لـ ${base}/USDT: ${ACTION_AR[bestAction]} [${grade}]`,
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
    min_target_pct: dynMinGrossPct,
    cost_model_pct: rtCostPct,
    rr_net: rrNet,
    safe_mode: safeModeTriggered,
    quant_summary: {
      ichimoku: q?.ichimoku.available ? q.ichimoku.position ?? null : null,
      vp_position: q?.volumeProfile.available ? q.volumeProfile.position ?? null : null,
      avwap_above: q?.anchoredVwap.available ? Boolean(q.anchoredVwap.above) : null,
      cvd_bias: q?.cvd.available ? q.cvd.bias ?? null : null,
      structure: q?.structure.available ? q.structure.state : null,
      vol_regime: volCode,
      trap_blocked: Boolean(q?.trapGuard.blocked),
    },
    plain_answers: plainAnswers,
    news_headlines: (news.headlines ?? []).slice(0, 5),
  };
}
