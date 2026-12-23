/**
 * FELO AI Personal Assistant (Egyptian Arabic & English) — STRICTLY grounded in Central Brain SSOT.
 *
 * Honesty Rule: This is a deterministic local intelligence engine (NOT an external paid LLM API).
 * It reads directly from Central Prices, Portfolio, Approved Central Decisions, Risk Gate, News & Audit Trail.
 * It is architecturally impossible for this assistant to invent a decision different from CentralBrain.
 */
import { fmtPrice } from '../format';
import { roundDec } from './decimal';
import type {
  AppLang,
  AuditEntry,
  ConsistencyReport,
  PortfolioState,
  PriceEntry,
  SystemHealthSnapshot,
  UnifiedDecision,
} from './types';

export interface AssistantContext {
  lang: AppLang;
  prices: Record<string, PriceEntry>;
  portfolio: PortfolioState;
  totalEquityUsd: number;
  cashUsd: number;
  investedUsd: number;
  totalPnlUsd: number;
  totalPnlPct: number;
  primaryDecision: UnifiedDecision | null;
  decisions: Record<string, UnifiedDecision>;
  consistency: ConsistencyReport;
  health: SystemHealthSnapshot;
  auditTrail: AuditEntry[];
  newsSummary: string | null;
  regimeLabel: string | null;
  fxEgp: number | null;
}

export interface AssistantReply {
  text: string;
  shouldReevaluate?: boolean;
  refSignalId?: string | null;
}

export function answerFeloQuestion(questionRaw: string, ctx: AssistantContext): AssistantReply {
  const q = questionRaw.trim().toLowerCase();
  const en = ctx.lang === 'en';
  const d = ctx.primaryDecision;
  const egp = ctx.fxEgp ? ` (≈ ${(ctx.totalEquityUsd * ctx.fxEgp).toLocaleString('en-US', { maximumFractionDigits: 0 })} EGP)` : '';

  if (/أعد|اعادة|حدث|تحديث|re-?eval|refresh|تحليل جديد/.test(q)) {
    return {
      text: en
        ? 'Requesting an official re-evaluation from the Central Decision Engine now. All pages will sync to the new version.'
        : 'بعتّ طلب إعادة تقييم رسمية لمحرك القرارات المركزي دلوقتي — أول ما يخلص كل الصفحات هتتحدث بنفس الإصدار المعتمد.',
      shouldReevaluate: true,
    };
  }

  if (!/أعمل|اعمل|what should/.test(q) && /كسبان|خسران|ربح|خسارة|فلوس|محفظ|رصيد|سيول|pnl|balance|cash|portfolio/.test(q)) {
    const sign = ctx.totalPnlUsd >= 0 ? '+' : '-';
    const pnlTxt = `${sign}$${Math.abs(roundDec(ctx.totalPnlUsd, 2)).toFixed(2)} (${ctx.totalPnlPct >= 0 ? '+' : ''}${roundDec(ctx.totalPnlPct, 2)}%)`;
    const posList = ctx.portfolio.positions.map((p) => `${p.base} ($${roundDec(p.amountUsd, 2)})`).join('، ');
    return {
      text: en
        ? `Total equity: $${roundDec(ctx.totalEquityUsd, 2)}${egp} | Cash: $${roundDec(ctx.cashUsd, 2)} | Invested: $${roundDec(ctx.investedUsd, 2)} | Net P&L (after est. fees): ${pnlTxt}. Holdings: ${posList || 'None (100% USDT Cash)'}. Portfolio v${ctx.portfolio.version}.`
        : `إجمالي فلوسك: $${roundDec(ctx.totalEquityUsd, 2)}${egp}\n• الكاش المتاح (سيولة): $${roundDec(ctx.cashUsd, 2)}\n• المستثمر في عملات: $${roundDec(ctx.investedUsd, 2)}\n• صافي المكسب/الخسارة: ${pnlTxt}\n• عملاتك الحالية: ${posList || 'مفيش (كل فلوسك سيولة USDT)'}\n(بيانات محفظة v${ctx.portfolio.version} — نفس الرقم في كل الصفحات).`,
      refSignalId: d?.signalId ?? null,
    };
  }

  if (/تغير|ليه.*اتغير|سجل|سبب التغيير|change|supersede|history/.test(q)) {
    const sup = ctx.auditTrail.find((a) => a.type === 'SUPERSEDE' || a.type === 'DECISION' || a.type === 'SAFE_MODE');
    if (!sup) {
      return {
        text: en
          ? 'No decision revisions recorded yet in this session.'
          : 'لسه مفيش تغييرات سابقة متسجلة في سجل القرارات حالياً.',
      };
    }
    return {
      text: en
        ? `Latest central registry update (${sup.type}): ${sup.summary} ${sup.signalId ? `[${sup.signalId}]` : ''}`
        : `آخر تحديث معتمد في سجل القرارات (${sup.type}): ${sup.summary}${sup.signalId ? ` • المعرّف: ${sup.signalId}` : ''}`,
      refSignalId: sup.signalId ?? null,
    };
  }

  if (/صحة|نظام|شغال|مقفول|انقطاع|تناقض|health|safe mode|consistent/.test(q)) {
    return {
      text: en
        ? `System Health: WS=${ctx.health.binanceWs}, Consistency=${ctx.consistency.passed}/${ctx.consistency.totalChecks} passed (${ctx.consistency.unresolved} unresolved). 24/7 Cloud Monitor: GitHub Actions every ~30m (not real-time when browser closed). Safe Mode=${ctx.consistency.safeModeTriggered ? 'ON' : 'OFF'}.`
        : `صحة النظام الآن:\n• بث Binance لايف: ${ctx.health.binanceWs === 'OPEN' ? 'متصل' : 'غير متصل/Snapshot'}\n• فحص منع التناقضات: ${ctx.consistency.passed}/${ctx.consistency.totalChecks} نجح (غير محلول: ${ctx.consistency.unresolved})\n• Safe Mode: ${ctx.consistency.safeModeTriggered ? `مفعّل (${ctx.consistency.safeModeReason})` : 'مغلق (سليم)'}\n• المتابعة عند قفل الموبايل: GitHub Actions كل ~30 دقيقة فقط.`,
    };
  }

  if (/أبيع|ابيع|اخرج|احتفظ|أحول|احول|sell|exit|hold|rotate/.test(q)) {
    if (!ctx.portfolio.positions.length) {
      return {
        text: en
          ? `You currently hold 0 Spot positions (100% USDT Cash: $${roundDec(ctx.cashUsd, 2)}). Nothing to sell right now.`
          : `أنت حالياً مش ماسك أي عملات (فلوسك كلها كاش USDT = $${roundDec(ctx.cashUsd, 2)}). مفيش حاجة تتباع دلوقتي.`,
      };
    }
    const lines = ctx.portfolio.positions.map((p) => {
      const dec = ctx.decisions[p.symbol];
      const act = dec ? (en ? dec.actionEn : dec.actionAr) : en ? 'Reviewing...' : 'جاري التقييم';
      const why = dec?.reasons[0] ?? '';
      return `• ${p.base}/USDT: ${act}${dec ? ` (${dec.signalId})` : ''}${why ? ` — ${why}` : ''}`;
    });
    return {
      text: (en ? 'Central Engine verdicts for your holdings:\n' : 'قرار المحرك المركزي لعملاتك الحالية:\n') + lines.join('\n'),
      refSignalId: d?.signalId ?? null,
    };
  }

  // Check if user mentioned a specific coin symbol
  const tokens = q.toUpperCase().match(/[A-Z0-9]+/g)??[];
  const symMatch = Object.values(ctx.decisions).find(
    item => tokens.some(token=>token===item.base||token===item.symbol),
  );
  if (!symMatch && tokens.some(t=>ctx.prices[t] || ctx.prices[t+'USDT'])) return {
    text: en?'Open the pair to run a fresh analysis.':'افتح العملة من السوق الأول عشان نراجع بياناتها ونصدر قرار حديث.'
  };
  if (symMatch) {
    return {
      text: en
        ? `${symMatch.base}/USDT — Approved Central Decision: ${symMatch.actionEn} [${symMatch.signalId} v${symMatch.decisionVersion}]. Price: ${fmtPrice(symMatch.currentPrice)}. Reason: ${symMatch.reasons[0] ?? '—'}. Risk Approved: ${symMatch.riskApproved ? 'YES' : `NO (${symMatch.riskVetoReason})`}.`
        : `${symMatch.base}/USDT — القرار المركزي المعتمد: ${symMatch.actionAr}\n• المعرّف: ${symMatch.signalId} (v${symMatch.decisionVersion})\n• السعر المركزي: ${fmtPrice(symMatch.currentPrice)}\n• السبب: ${symMatch.reasons[0] ?? '—'}\n• موافقة المخاطر: ${symMatch.riskApproved ? 'معتمد ✅' : `مرفوض ❌ (${symMatch.riskVetoReason})`}`,
      refSignalId: symMatch.signalId,
    };
  }

  // Default: "What should I do now?" / Best opportunity / Market forecast
  if (!d) {
    return {
      text: en
        ? `Central Engine is still gathering verified data. Stay in USDT cash ($${roundDec(ctx.cashUsd, 2)}) until the decision is validated.`
        : `المحرك المركزي لسه بيجمع ويتحقق من البيانات الحية. خليك في كاش USDT ($${roundDec(ctx.cashUsd, 2)}) لحد ما يطلع القرار المعتمد.`,
    };
  }
  const reasonLine = d.reasons[0] ?? '';
  const riskLine = d.riskVetoReason ? (en ? `\nRisk veto: ${d.riskVetoReason}` : `\nرفض المخاطر: ${d.riskVetoReason}`) : '';
  return {
    text: en
      ? `Approved Central Decision (${d.signalId} v${d.decisionVersion}): ${d.actionEn} on ${d.base}/USDT @ ${fmtPrice(d.currentPrice)}.\n• Recommended amount: $${roundDec(d.recommendedAmountUsd, 2)}\n• Why: ${reasonLine}${riskLine}\n• Market Regime: ${ctx.regimeLabel ?? 'Updating'}\n(Local deterministic assistant — zero external LLM hallucinations; mirrors Central Decision Engine exactly.)`
      : `أفضل قرار مركزي معتمد دلوقتي:\n• القرار: ${d.actionAr} (${d.base}/USDT)\n• السعر المركزي: ${fmtPrice(d.currentPrice)} • المبلغ المقترح: $${roundDec(d.recommendedAmountUsd, 2)}\n• حالة السوق: ${ctx.regimeLabel ?? 'جاري التحديث'}\n• السبب: ${reasonLine}${riskLine}\n• المعرّف: ${d.signalId} (v${d.decisionVersion})\n(ملاحظة شفافة: المساعد يقرأ مباشرة من المحرك المركزي المحلي — لا يستخدم LLM خارجي ولا يختلف عن الشاشة الرئيسية أبداً.)`,
    refSignalId: d.signalId,
  };
}
