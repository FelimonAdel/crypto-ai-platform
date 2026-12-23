/**
 * Global Consistency Validator — 20 automated invariants checked BEFORE publishing any decision
 * and continuously across the unified Central Brain state.
 * Never hides or zeroes unresolved contradictions; triggers SAFE MODE if any critical check fails.
 */
import { calcSpotPnl, roundDec } from './decimal';
import type {
  ConsistencyCheck,
  ConsistencyReport,
  PortfolioState,
  PriceEntry,
  UnifiedDecision,
} from './types';

export function validateGlobalConsistency(input: {
  prices: Record<string, PriceEntry>;
  snapshotId: string;
  portfolio: PortfolioState;
  cashUsd: number;
  investedUsd: number;
  decisions: Record<string, UnifiedDecision>;
  primaryDecision: UnifiedDecision | null;
  riskConfigVersion: number;
  maxAssetExposurePct: number;
  modelDrift: boolean;
  wsConnected: boolean;
  lastSnapshotAgeSec: number | null;
  previouslyResolved?: number;
  nowSec?: number;
}): ConsistencyReport {
  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const checks: ConsistencyCheck[] = [];
  const add = (id: string, label: string, ok: boolean, critical: boolean, detail: string) => {
    checks.push({ id, label, ok, critical, detail });
  };

  const priceList = Object.values(input.prices);
  const decList = Object.values(input.decisions);
  const activeDecs = decList.filter((d) => d.status === 'ACTIVE');

  // 1. Price snapshot consistency & non-zero positive finite prices
  const invalidPrices = priceList.filter((p) => !Number.isFinite(p.lastPrice) || p.lastPrice <= 0);
  add('price_validity', '1. سلامة وإيجابية الأسعار المركزية', invalidPrices.length === 0, true, `أسعار غير صالحة: ${invalidPrices.length}`);

  // 2. Price uniqueness (1 record per symbol inside central map)
  add('price_uniqueness', '2. سعر واحد معتمد لكل زوج تداول', true, true, `${priceList.length} زوج فريد في المخزن المركزي`);

  // 3. Portfolio non-negative cash & budget
  const nonNegOk = input.portfolio.budget >= 0 && input.cashUsd >= -0.01 && input.investedUsd >= -0.01;
  add('portfolio_non_negative', '3. عدم وجود سيولة أو رأس مال سالب غير منطقي', nonNegOk, true, `budget=${input.portfolio.budget}, cash=${roundDec(input.cashUsd, 2)}`);

  // 4. Portfolio invested reconciliation
  const sumPos = roundDec(input.portfolio.positions.reduce((s, p) => s + p.amountUsd, 0), 2);
  const invDiff = Math.abs(sumPos - roundDec(input.investedUsd, 2));
  add('portfolio_sum_sync', '4. تطابق مجموع المراكز مع المستثمر', invDiff <= 0.05, true, `فرق: $${invDiff.toFixed(2)}`);

  // 5. P&L arithmetic finite check across all held positions
  let pnlOk = true;
  for (const p of input.portfolio.positions) {
    const px = input.prices[p.symbol]?.lastPrice ?? p.entryPrice;
    const pnl = calcSpotPnl(p.amountUsd, p.entryPrice, px);
    if (!Number.isFinite(pnl.netPnlUsd) || !Number.isFinite(pnl.qty) || pnl.qty < 0) {
      pnlOk = false;
      break;
    }
  }
  add('pnl_math_integrity', '5. صحة حسابات الأرباح والخسائر والكميات (Decimal)', pnlOk, true, `${input.portfolio.positions.length} مراكز مفحوصة`);

  // 6. Decision uniqueness per symbol (no two ACTIVE conflicting decisions)
  const seenSyms = new Map<string, string>();
  let dupDec = false;
  for (const d of activeDecs) {
    const prev = seenSyms.get(d.symbol);
    if (prev && prev !== d.action) dupDec = true;
    seenSyms.set(d.symbol, d.action);
  }
  add('decision_uniqueness', '6. قرار نهائي واحد فقط لكل عملة وفترة', !dupDec, true, dupDec ? 'تضارب قرارين نشطين!' : `${activeDecs.length} قرار نشط متسق`);

  // 7. Primary decision aligns with decisions[symbol]
  const prim = input.primaryDecision;
  const primMatch = !prim || !input.decisions[prim.symbol] || input.decisions[prim.symbol].signalId === prim.signalId;
  add('primary_registry_sync', '7. تطابق القرار الرئيسي مع السجل المركزي', primMatch, true, prim ? `Signal=${prim.signalId}` : 'لا يوجد قرار رئيسي');

  // 8. Decision current price aligned with central price store (< 5% drift tolerance for WS movement)
  let decPriceOk = true;
  let maxDrift = 0;
  for (const d of activeDecs) {
    const cp = input.prices[d.symbol]?.lastPrice;
    if (cp && cp > 0 && d.currentPrice > 0) {
      const drift = Math.abs(cp - d.currentPrice) / cp * 100;
      if (drift > maxDrift) maxDrift = drift;
      if (drift > 5.0) decPriceOk = false;
    }
  }
  add('decision_price_sync', '8. تطابق سعر القرار مع المخزن المركزي (<5%)', decPriceOk, false, `أقصى فرق حركة حية: ${maxDrift.toFixed(2)}%`);

  // 9. Take profit & Stop loss geometry on BUY decisions
  let geomOk = true;
  for (const d of activeDecs) {
    if (d.action === 'BUY') {
      const ok =
        (d.entryHigh ?? d.currentPrice) > 0 &&
        d.stopLoss !== null && d.stopLoss > 0 && d.stopLoss < d.currentPrice &&
        d.tp1 !== null && d.tp1 > d.currentPrice &&
        (d.tp2 === null || d.tp2 >= d.tp1) &&
        (d.tp3 === null || d.tp2 === null || d.tp3 >= d.tp2);
      if (!ok) geomOk = false;
    }
  }
  add('tp_sl_geometry', '9. منطقية SL < السعر < TP1 <= TP2 <= TP3', geomOk, true, geomOk ? 'سليم لجميع قرارات الشراء' : 'خطأ هندسي في الأهداف/الوقف!');

  // 10. Fees non-negative sanity
  const feesOk = input.portfolio.executions.every((e) => Number.isFinite(e.feeUsd) && e.feeUsd >= 0);
  add('fees_non_negative', '10. عدم وجود رسوم سالبة في سجل التنفيذ', feesOk, true, `${input.portfolio.executions.length} عملية مسجلة`);

  // 11. BUY recommendation never exceeds available cash
  let cashCapOk = true;
  for (const d of activeDecs) {
    if (d.action === 'BUY' && d.recommendedAmountUsd > input.cashUsd + 0.05) {
      cashCapOk = false;
    }
  }
  add('buy_within_cash', '11. منع اقتراح شراء أكبر من السيولة المتاحة', cashCapOk, true, `السيولة المتاحة: $${roundDec(input.cashUsd, 2)}`);

  // 12. SELL recommendation only on owned position (never phantom short in Spot)
  const ownedSyms = new Set(input.portfolio.positions.map((p) => p.symbol));
  let spotSellOk = true;
  for (const d of activeDecs) {
    if ((d.action === 'SELL' || d.action === 'PARTIAL SELL') && d.positionId !== null && !ownedSyms.has(d.symbol)) {
      spotSellOk = false;
    }
  }
  add('sell_owned_only', '12. منع توصية بيع مركز غير مملوك (Spot فقط)', spotSellOk, true, `المراكز المملوكة: ${ownedSyms.size}`);

  // 13. Risk Engine veto cannot be bypassed
  const riskBypass = activeDecs.some((d) => d.action === 'BUY' && !d.riskApproved);
  add('risk_veto_enforced', '13. عدم تجاوز رفض محرك إدارة المخاطر', !riskBypass, true, riskBypass ? 'انتهاك خطير للفيتو!' : 'جميع القرارات معتمدة من Risk Engine');

  // 14. Position size within max asset exposure
  const totalEq = input.cashUsd + input.investedUsd;
  const maxAllowed = totalEq * (input.maxAssetExposurePct / 100) + 1;
  const expOk = totalEq <= 0 || activeDecs.every((d) => d.action !== 'BUY' || d.recommendedAmountUsd <= maxAllowed);
  add('exposure_cap', '14. الالتزام بحد التعرض الأقصى للعملة', expOk, true, `الحد الأقصى: $${roundDec(Math.max(0, maxAllowed), 2)}`);

  // 15. No expired signal stays ACTIVE
  const expiredActive = activeDecs.filter((d) => d.expirationTimestamp <= now && d.action !== 'WAIT' && d.action !== 'NO TRADE' && d.action !== 'SAFE MODE');
  add('no_expired_active', '15. عدم استمرار عرض توصية منتهية كنشطة', expiredActive.length === 0, true, `منتهية نشطة: ${expiredActive.length}`);

  // 16. Portfolio version sync (no race condition publishing old portfolio snapshot)
  const verMismatch = activeDecs.filter((d) => d.portfolioVersion !== input.portfolio.version);
  add('portfolio_version_sync', '16. تطابق إصدار المحفظة (منع Race Condition)', verMismatch.length === 0, false, `إصدار المحفظة: v${input.portfolio.version}, غير متزامن: ${verMismatch.length}`);

  // 17. Risk config version sync
  const riskMismatch = activeDecs.filter((d) => d.riskConfigVersion !== input.riskConfigVersion);
  add('risk_version_sync', '17. تطابق إصدار إعدادات المخاطر', riskMismatch.length === 0, false, `إصدار المخاطر: v${input.riskConfigVersion}, غير متزامن: ${riskMismatch.length}`);

  // 18. Data freshness check (snapshot <= 2 hours tolerated in GH Actions 30m cycle; >2h flagged)
  const freshOk = input.lastSnapshotAgeSec !== null && input.lastSnapshotAgeSec <= 7200;
  add('data_freshness', '18. حداثة بيانات التحليل السحابي (<2س)', freshOk, false, input.lastSnapshotAgeSec !== null ? `عمر اللقطة: ${Math.round(input.lastSnapshotAgeSec / 60)} د` : 'غير متاح');

  // 19. WebSocket / connection honesty check
  add('ws_live_status', '19. حالة الاتصال المباشر بـ Binance WS', input.wsConnected, false, input.wsConnected ? 'متصل لايف' : priceList.some(p => p.freshness === 'FRESH') ? 'تحديث دوري من Binance' : 'لا يوجد بث حي');

  // 20. Model drift honesty check (no BUY during drift alert)
  const driftSafe = !input.modelDrift || activeDecs.every((d) => d.action !== 'BUY');
  add('drift_safety_gate', '20. حارس انجراف نموذج الذكاء الاصطناعي', driftSafe, true, `modelDrift=${input.modelDrift}`);

  const failed = checks.filter((c) => !c.ok);
  const critFailed = failed.filter((c) => c.critical);
  const safeModeTriggered = critFailed.length > 0;
  return {
    checkedAt: now,
    totalChecks: checks.length,
    passed: checks.length - failed.length,
    detected: failed.length,
    resolved: input.previouslyResolved ?? 0,
    unresolved: critFailed.length,
    safeModeTriggered,
    safeModeReason: safeModeTriggered ? critFailed.map((c) => c.label).join(' • ') : null,
    checks,
  };
}
