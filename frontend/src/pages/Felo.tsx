import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ExecutionCard } from '../components/ExecutionCard';
import { FeloAssistant } from '../components/FeloAssistant';
import { MarketClockCard } from '../components/MarketClockCard';
import { OrSolutionCard } from '../components/OrSolutionCard';
import { Pct } from '../components/ui';
import { useCentralBrain } from '../core/centralBrain';
import { fmtUtcLocal } from '../core/decimal';
import { fmtPrice } from '../format';

function fmtUsd(v: number | null | undefined, signed = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function Felo() {
  const b = useCentralBrain();
  const en = b.lang === 'en';
  const [showWhy, setShowWhy] = useState(false);
  const [showClock, setShowClock] = useState(false);

  const pf = b.portfolioSummary;
  const d = b.primaryDecision;
  const egpRate = b.macro?.fx_rates?.EGP ?? null;
  const heroTone =
    !d || d.action === 'WAIT' || d.action === 'NO TRADE' || d.action === 'HOLD'
      ? 'adv-wait'
      : d.action === 'BUY'
        ? 'adv-buy'
        : 'adv-sell';

  const nextReview = d ? fmtUtcLocal(d.expirationTimestamp).local : '—';
  const qualScore = d?.orSolution?.signal_quality_score ?? null;
  const dataScore = d?.orSolution?.data_quality_score ?? null;
  const riskScore = d?.orSolution?.risk_score ?? null;
  const calProb = d?.orSolution?.estimated_prob_success ?? null;

  return (
    <div className="page felo-page">
      {/* Unified Header */}
      <div className="felo-top-bar">
        <div>
          <h1 className="felo-brand-title">
            <span className="felo-spark">🎯</span> {en ? 'My Decisions — What Should I Do Now?' : 'قراراتي — أعمل إيه دلوقتي؟'}
          </h1>
          <p className="muted small num">
            {en
              ? `Single Central Brain (OR v4) • ${b.snapshotId} • Portfolio v${b.portfolio.version} • Risk v${b.riskConfigVersion}`
              : `عقل مركزي واحد (OR v4) • ${b.snapshotId} • محفظة v${b.portfolio.version} • مخاطر v${b.riskConfigVersion}`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Link to="/health" className={`sig-badge ${b.consistency.unresolved === 0 ? 'sig-buy' : 'sig-sell'}`}>
            {b.consistency.unresolved === 0 ? (en ? '● Consistent' : '● متسق') : (en ? '⚠ Check Health' : '⚠ فحص الأمان')}
          </Link>
        </div>
      </div>

      {/* Consistency / Safe Mode Banner */}
      {b.health.safeModeReason && (
        <div className="card felo-warn-banner">
          <div style={{ fontWeight: 900, color: '#f6465d' }}>
            {en ? '🛑 SAFE MODE ACTIVE — New BUY trades blocked' : '🛑 وضع الأمان (SAFE MODE) مفعّل — تم إيقاف التوصيات الشرائية'}
          </div>
          <div className="small" style={{ marginTop: 4 }}>{b.health.safeModeReason}</div>
        </div>
      )}

      {/* 3-Second Money Snapshot (EXACT same figures as Portfolio!) */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">{en ? 'Total Equity' : 'إجمالي فلوسي كام؟'}</div>
          <div className="stat-val num">{fmtUsd(pf.totalEquityUsd)}</div>
          <div className="small muted num">
            {egpRate ? `≈ ${(pf.totalEquityUsd * egpRate).toLocaleString('en-US', { maximumFractionDigits: 0 })} ج.م` : 'USDT/USD'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Winning or Losing?' : 'كسبان ولا خسران؟'}</div>
          <div className={`stat-val num ${pf.totalPnlUsd >= 0 ? 'up' : 'down'}`}>{fmtUsd(pf.totalPnlUsd, true)}</div>
          <div className="small muted num"><Pct v={pf.totalPnlPct} /> {en ? '(incl. fees)' : '(بعد المصاريف التقديرية)'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Available Cash (USDT)' : 'معايا سيولة كام؟'}</div>
          <div className="stat-val num">{fmtUsd(pf.cashUsd)}</div>
          <div className="small muted">{en ? `Invested: ${fmtUsd(pf.investedUsd)}` : `مستثمر: ${fmtUsd(pf.investedUsd)}`}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Pairs Scanned' : 'أزواج Binance المفحوصة'}</div>
          <div className="stat-val num">{b.scanStats.totalPairs}</div>
          <div className="small muted">
            {b.scanStats.activeScanning
              ? `${b.scanStats.scanDone}/${b.scanStats.scanTotal} ...`
              : en
                ? `${b.scanStats.liquidEligible} eligible • ${b.scanStats.excludedIlliquid} low-liq`
                : `${b.scanStats.liquidEligible} مؤهل • ${b.scanStats.excludedIlliquid} مستبعد (سيولة)`}
          </div>
        </div>
      </div>

      {/* Main Hero: ONE Clear Personal Decision (15 plain Egyptian Arabic answers) */}
      <section className={`card felo-hero ${heroTone}`}>
        <div className="felo-hero-head">
          <span className="felo-step-pill">
            {b.aiStatus?.regime?.label_ar ?? (en ? 'Reading market regime...' : 'جاري قراءة حالة السوق')}
          </span>
          <span className="sig-badge num">
            {d ? `${d.signalId} • v${d.decisionVersion}` : en ? 'Evaluating...' : 'جاري التحقق...'}
          </span>
        </div>

        <h2 className="felo-hero-title">
          {!d
            ? (en ? 'Waiting for live verified data...' : 'ثانية واحدة — بنفحص السوق ونتأكد من تطابق الأسعار...')
            : d.action === 'BUY'
              ? (en ? `BUY ${d.base}/USDT` : `أفضل قرار دلوقتي: اشتري ${d.base}/USDT`)
              : d.action === 'SELL'
                ? (en ? `EXIT ${d.base}/USDT → USDT` : `أفضل قرار دلوقتي: اخرج من ${d.base}/USDT إلى USDT`)
                : d.action === 'PARTIAL SELL'
                  ? (en ? `PARTIAL SELL on ${d.base}/USDT` : `أفضل قرار: بيع جزء من ${d.base}/USDT لحجز ربح`)
                  : d.action === 'HOLD'
                    ? (en ? `HOLD ${d.base}/USDT` : `أفضل قرار: خليك محتفظ بـ ${d.base}/USDT`)
                    : d.action === 'SAFE MODE'
                      ? (en ? 'SAFE MODE — Stay in USDT Cash' : 'وضع الأمان: خليك في كاش USDT الآن')
                      : (en ? 'Best Move: Stay in USDT Cash (WAIT)' : 'أفضل قرار دلوقتي: انتظر وخليك في كاش USDT')}
        </h2>

        {d && (
          <div className="small" style={{ display: 'grid', gap: 5, lineHeight: 1.6, marginTop: 8 }}>
            <div><b>• {en ? 'Coin / Action:' : 'أعمل إيه وفي أنهي عملة؟'}</b> {en ? d.actionEn : d.actionAr} ({d.symbol})</div>
            <div className="num"><b>• {en ? 'Allocation / Entry:' : 'أخصص كام وعند سعر كام؟'}</b> {d.action === 'BUY' ? `${fmtUsd(d.recommendedAmountUsd)} ≈ ${d.recommendedQty} ${d.base} @ ${fmtPrice(d.currentPrice)}` : en ? '$0 (preserve cash)' : '$0 (حفاظ على السيولة)'}</div>
            <div className="num"><b>• {en ? 'Sell / Stop Loss:' : 'أبيع فين / وقف الخسارة:'}</b> {fmtPrice(d.tp2)} / <span className="down">{fmtPrice(d.stopLoss)}</span></div>
            <div className="num">
              <b>• {en ? 'Potential Net Profit / Loss:' : 'مكسب / خسارة محتملة (بعد المصاريف):'}</b>{' '}
              <span className="up">{fmtUsd(d.potentialProfitUsd, true)}</span> / <span className="down">{fmtUsd(d.potentialLossUsd, true)}</span>
            </div>
            <div><b>• {en ? 'Horizon & Next Review:' : 'المدة المتوقعة / إمتى أراجع القرار:'}</b> {d.expectedHoldingPeriod} • <span className="num">{nextReview}</span></div>
            <div><b>• {en ? 'Why this fits you:' : 'ليه القرار ده مناسب ليا؟'}</b> {d.reasons[0] ?? 'حماية رأس المال أولاً.'}</div>
            <div><b>• {en ? 'What could go wrong:' : 'إيه اللي ممكن يخلي القرار غلط؟'}</b> {d.failureRisks[0]}</div>
          </div>
        )}

        {d?.orSolution && (
          <div className="felo-plan-grid num" style={{ marginTop: 10 }}>
            <div><span className="small muted">{en ? 'Signal Quality' : 'جودة الإشارة'}</span><b>{qualScore !== null ? `${Math.round(qualScore)}/100` : '—'}</b></div>
            <div><span className="small muted">{en ? 'Data Quality' : 'جودة البيانات'}</span><b>{dataScore !== null ? `${Math.round(dataScore)}/100` : '—'}</b></div>
            <div><span className="small muted">{en ? 'Risk Score' : 'المخاطرة'}</span><b>{riskScore !== null ? `${Math.round(riskScore)}/100` : '—'}</b></div>
            <div><span className="small muted">{en ? 'Calibrated Prob' : 'احتمال معايَر'}</span><b>{calProb !== null ? `${Math.round(calProb * 100)}%` : (en ? 'Unavailable' : 'غير موثوق بعد')}</b></div>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button type="button" className="btn ghost small" onClick={() => setShowWhy((v) => !v)}>
            {showWhy ? (en ? 'Hide details ▲' : 'إخفاء التفاصيل الفنية ▲') : (en ? 'Why this decision? ▼' : 'ليه القرار ده؟ (التفاصيل الكاملة) ▼')}
          </button>
          <button type="button" className="btn ghost small" onClick={b.reevaluateNow}>
            {en ? 'Re-evaluate All ↻' : 'أعد التقييم المركزي ↻'}
          </button>
          <button type="button" className="btn ghost small" onClick={() => setShowClock((v) => !v)}>
            {showClock ? (en ? 'Hide Clock ▲' : 'إخفاء ساعة السوق ▲') : (en ? 'Market Clock ▼' : '🕒 ساعة السوق ▼')}
          </button>
        </div>

        <div className="small muted" style={{ marginTop: 8 }}>
          {en
            ? 'Note: Quality Score ≠ Probability of Success. No profit is guaranteed; Spot only, zero leverage, zero auto-trading.'
            : 'توضيح علمي: جودة الإشارة ≠ احتمال النجاح المؤكد. لا يوجد ضمان أرباح — Spot فقط بدون رافعة أو تنفيذ تلقائي.'}
        </div>
      </section>

      {showWhy && d?.orSolution && <OrSolutionCard or={d.orSolution} defaultOpen />}
      {showClock && <MarketClockCard />}

      {/* One Unified Execution Card (Binance Link + Confirmed Buttons) */}
      {d && <ExecutionCard decision={d} />}

      {/* Held Positions Lifecycle Monitor (100% synced with Central Engine!) */}
      {pf.positionViews.length > 0 && (
        <section className="card">
          <div className="felo-sec-head">
            <h3 style={{ margin: 0 }}>{en ? `Open Positions Monitor (${pf.positionViews.length})` : `متابعة صفقاتك المفتوحة (${pf.positionViews.length})`}</h3>
            <Link to="/portfolio" className="btn ghost small">{en ? 'Manage Portfolio ←' : 'إدارة محفظتي ←'}</Link>
          </div>
          <div className="felo-held-list">
            {pf.positionViews.map((pv) => (
              <Link key={pv.id} to={`/coin/${pv.symbol}`} className="felo-held-row">
                <div>
                  <b className="num">{pv.base}/USDT</b>
                  <div className="small muted num">
                    {fmtPrice(pv.entryPrice)} → {fmtPrice(pv.currentPrice)} •{' '}
                    <span className={pv.pnl.netPnlUsd >= 0 ? 'up' : 'down'}>{fmtUsd(pv.pnl.netPnlUsd, true)} (<Pct v={pv.pnl.netPnlPct} />)</span>
                  </div>
                </div>
                <span className={`sig-badge ${pv.centralDecision?.action === 'SELL' ? 'sig-sell' : pv.centralDecision?.action === 'HOLD' ? 'sig-buy' : 'sig-hold'}`}>
                  {pv.centralDecision ? (en ? pv.centralDecision.actionEn : pv.centralDecision.actionAr) : '—'}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Built-in FELO AI Personal Assistant */}
      <FeloAssistant />

      {/* Dynamic Exclusion Transparency */}
      <div className="card small muted" style={{ lineHeight: 1.6 }}>
        <b>{en ? 'Dynamic Universe Filter:' : 'شفافية مسح أزواج Binance:'}</b>{' '}
        {en
          ? `Scanned ${b.scanStats.totalPairs} live Spot pairs • Eligible (liq ≥ $${(b.riskConfig.minLiquidityUsd / 1e6).toFixed(0)}M): ${b.scanStats.liquidEligible} • Excluded low-liquidity: ${b.scanStats.excludedIlliquid} • Excluded stable/synthetic: ${b.scanStats.excludedSynthetic} • Deep OR v4 vetted: ${b.scanStats.deepScanned}.`
          : `إجمالي أزواج Spot المفحوصة: ${b.scanStats.totalPairs} • مؤهلة (سيولة ≥ $${(b.riskConfig.minLiquidityUsd / 1e6).toFixed(0)}M): ${b.scanStats.liquidEligible} • مستبعدة لضعف السيولة: ${b.scanStats.excludedIlliquid} • عملات مستقرة/مشتقة مستبعدة: ${b.scanStats.excludedSynthetic} • فُحصت عميقاً بمحرك OR v4: ${b.scanStats.deepScanned}.`}
      </div>
    </div>
  );
}
