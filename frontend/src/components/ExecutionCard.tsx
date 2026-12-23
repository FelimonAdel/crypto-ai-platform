import { useState } from 'react';
import { useCentralBrain } from '../core/centralBrain';
import { fmtUtcLocal } from '../core/decimal';
import type { UnifiedDecision } from '../core/types';
import { fmtPrice } from '../format';
import { usePaperTrading } from '../hooks/usePaperTrading';

export function ExecutionCard({ decision: d }: { decision: UnifiedDecision }) {
  const b = useCentralBrain();
  const paper = usePaperTrading();
  const en = b.lang === 'en';
  const [confirmMode, setConfirmMode] = useState<'BUY' | 'SELL' | 'PARTIAL_SELL' | null>(null);
  const [priceDraft, setPriceDraft] = useState(String(d.currentPrice));
  const [amtDraft, setAmtDraft] = useState(String(d.recommendedAmountUsd || 50));
  const [feeDraft, setFeeDraft] = useState(String(((d.recommendedAmountUsd || 50) * 0.001).toFixed(2)));
  const [msg, setMsg] = useState<string | null>(null);

  const binanceUrl = `https://www.binance.com/en/trade/${d.base}_USDT?type=spot`;
  const expTime = fmtUtcLocal(d.expirationTimestamp);
  const isBuy = d.action === 'BUY' && d.riskApproved;
  const heldPos = b.portfolio.positions.find((p) => p.id === d.positionId) ?? null;

  const confirmAction = () => {
    const px = Number(priceDraft);
    const amt = Number(amtDraft);
    const fee = Number(feeDraft);
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(fee) || fee < 0) {
      setMsg(en ? 'Enter valid price and fee.' : 'أدخل سعر ورسوم صحيحة.');
      return;
    }
    if (confirmMode === 'BUY') {
      if (!Number.isFinite(amt) || amt <= 0 || amt > b.portfolioSummary.cashUsd + 0.01) {
        setMsg(en ? `Insufficient available cash ($${b.portfolioSummary.cashUsd.toFixed(2)}).` : `المبلغ أكبر من السيولة المتاحة ($${b.portfolioSummary.cashUsd.toFixed(2)}).`);
        return;
      }
      b.addPosition({ symbol: d.symbol, base: d.base, amountUsd: amt, entryPrice: px, feePaidUsd: fee, signalId: d.signalId, note: `تنفيذ يدوي بناءً على ${d.signalId}` });
      setMsg(en ? 'Recorded BUY into unified portfolio.' : `تم تسجيل شراء ${d.base}/USDT في المحفظة الموحدة ✓`);
    } else if (confirmMode === 'SELL' && heldPos) {
      b.executePartialSell(heldPos.id, 1, px, fee, d.signalId);
      setMsg(en ? 'Recorded full SELL into unified portfolio.' : `تم تسجيل بيع كامل ${d.base}/USDT ✓`);
    } else if (confirmMode === 'PARTIAL_SELL' && heldPos) {
      b.executePartialSell(heldPos.id, 0.5, px, fee, d.signalId);
      setMsg(en ? 'Recorded 50% partial SELL.' : `تم تسجيل بيع جزئي 50% من ${d.base}/USDT ✓`);
    }
    setConfirmMode(null);
    window.setTimeout(() => setMsg(null), 4000);
  };

  const addToPaper = async () => {
    const amt = Math.min(d.recommendedAmountUsd, paper.stats.cashUsd);
    if(!isBuy || amt<10) { setMsg(en?'Not enough paper cash.':'السيولة التجريبية غير كافية.'); return; }
    await paper.openTrade({
      symbol: d.symbol,
      base: d.base,
      amountUsd: amt,
      entryPrice: d.currentPrice,
      stopLoss: d.stopLoss,
      takeProfit: d.tp2,
      strategyVersion: d.strategyVersion,
      modelVersion: d.modelVersion,
      note: `${d.signalId} (تجريبي)`,
    });
    setMsg(en ? 'Added to SHA-256 Paper Trading ledger.' : `تمت إضافة ${d.base}/USDT للتداول التجريبي (SHA-256) ✓`);
    window.setTimeout(() => setMsg(null), 4000);
  };

  const watched = b.portfolio.watchedSymbols.includes(d.symbol);

  return (
    <div className="card" style={{ borderColor: isBuy ? 'rgba(14,203,129,0.4)' : 'rgba(255,255,255,0.1)' }}>
      <div className="felo-sec-head">
        <div>
          <div className="small muted num">
            {d.signalId} • v{d.decisionVersion} • {d.marketSnapshotId}
          </div>
          <h3 style={{ margin: '2px 0' }}>
            {d.base}/USDT — {en ? d.actionEn : d.actionAr}
          </h3>
        </div>
        <a href={binanceUrl} target="_blank" rel="noreferrer" className="btn ghost small">
          {en ? 'Open on Binance ↗' : 'افتح على Binance Spot ↗'}
        </a>
      </div>

      {isBuy&&<div className="felo-plan-grid num" style={{ marginTop: 8 }}>
        <div><span className="small muted">{en ? 'Live Price' : 'السعر الحالي'}</span><b>{fmtPrice(d.currentPrice)}</b></div>
        <div><span className="small muted">{en ? 'Stop Loss' : 'وقف الخسارة'}</span><b className="down">{fmtPrice(d.stopLoss)}</b></div>
        <div><span className="small muted">{en ? 'Target 1 / 2' : 'هدف 1 / 2'}</span><b className="up">{fmtPrice(d.tp1)} / {fmtPrice(d.tp2)}</b></div>
        <div><span className="small muted">{en ? 'Suggested Size' : 'المبلغ المقترح'}</span><b>${d.recommendedAmountUsd.toFixed(2)}</b></div>
      </div>}

      <div className="small muted" style={{ marginTop: 8, lineHeight: 1.55 }}>
        • <b>{en ? 'Order Type:' : 'نوع الأمر المقترح:'}</b> {d.orderType === 'LIMIT' ? 'Limit (محدد السعر لتقليل الانزلاق)' : 'مراقبة فقط'} • <b>{en ? 'Expires:' : 'صالح حتى:'}</b> <span className="num">{expTime.local}</span>
        <br />
        {en?'For local records only. No live orders.':'أي تسجيل هنا بيحدّث المحفظة اليدوية على جهازك فقط.'}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        {isBuy && <button
          type="button"
          className="btn primary small"
          onClick={() => {
            setPriceDraft(String(d.currentPrice));
            setAmtDraft(String(Math.min(d.recommendedAmountUsd || 50, b.portfolioSummary.cashUsd || 50)));
            setConfirmMode('BUY');
          }}
        >
          {en ? 'I executed BUY' : 'نفذت الشراء ✓'}
        </button>}
        {heldPos && d.action.includes('SELL') && (
          <>
            <button
              type="button"
              className="btn ghost small down"
              onClick={() => { setPriceDraft(String(d.currentPrice)); setFeeDraft(String((heldPos.qty*d.currentPrice*b.riskConfig.feeRoundTripPct/200).toFixed(4)));setConfirmMode('SELL'); }}
            >
              {en ? 'I executed SELL' : 'نفذت البيع'}
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => { setPriceDraft(String(d.currentPrice)); setFeeDraft(String((heldPos.qty*d.currentPrice*b.riskConfig.feeRoundTripPct/400).toFixed(4)));setConfirmMode('PARTIAL_SELL'); }}
            >
              {en ? 'Partial SELL (50%)' : 'نفذت بيع جزء (50%)'}
            </button>
          </>
        )}
        {isBuy && <button type="button" className="btn ghost small" onClick={() => void addToPaper()}>
          {en ? 'Add to Paper Trading' : 'أضف للتداول التجريبي'}
        </button>}
        <button type="button" className="btn ghost small" onClick={() => b.toggleWatchSymbol(d.symbol)}>
          {watched ? (en ? 'Watching ★' : 'تتم المتابعة ★') : (en ? 'Follow' : 'تابع الفرصة')}
        </button>
        <button type="button" className="btn ghost small muted" onClick={() => b.dismissSignal(d.signalId)}>
          {en ? 'Dismiss' : 'تجاهل الفرصة'}
        </button>
      </div>

      {confirmMode && (
        <div className="or-reasons-box" style={{ marginTop: 12, borderColor: 'rgba(240,185,11,0.5)' }}>
          <div className="or-reasons-title">
            {confirmMode === 'BUY' ? 'تأكيد تسجيل عملية الشراء الفعلية' : confirmMode === 'SELL' ? 'تأكيد تسجيل البيع الكامل' : 'تأكيد بيع 50% من المركز'}
          </div>
          <div className="felo-risk-grid" style={{ marginTop: 6 }}>
            <label className="felo-field">
              <span className="small muted">السعر الفعلي المنفذ</span>
              <input className="search num" type="number" step="any" value={priceDraft} onChange={(e) => setPriceDraft(e.target.value)} />
            </label>
            {confirmMode === 'BUY' && (
              <label className="felo-field">
                <span className="small muted">المبلغ الفعلي (USDT)</span>
                <input className="search num" type="number" step="any" value={amtDraft} onChange={(e) => setAmtDraft(e.target.value)} />
              </label>
            )}
            <label className="felo-field">
              <span className="small muted">الرسوم الفعلية (USD)</span>
              <input className="search num" type="number" step="any" value={feeDraft} onChange={(e) => setFeeDraft(e.target.value)} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn primary small" onClick={confirmAction}>تأكيد وتسجيل</button>
            <button type="button" className="btn ghost small" onClick={() => setConfirmMode(null)}>إلغاء</button>
          </div>
        </div>
      )}

      {msg && <div className="info-banner" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  );
}
