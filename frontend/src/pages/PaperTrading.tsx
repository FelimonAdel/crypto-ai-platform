import { useMemo, useState } from 'react';
import { api } from '../api';
import { Pct } from '../components/ui';
import { fmtPrice, fmtTime, isNum } from '../format';
import { usePaperTrading } from '../hooks/usePaperTrading';
import { usePolling } from '../hooks/usePolling';
import { useTickers } from '../live/LiveContext';

function fmtUsd(v: number, signed = false) {
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PaperTrading() {
  const { startingBalanceUsd, trades, stats, chainValid, setStartingBalance, openTrade, closeTrade, resetLedger } =
    usePaperTrading();
  const ovQ = usePolling(api.overview, 30_000);
  const tickers = useTickers();

  const [symbol, setSymbol] = useState('BTCUSDT');
  const [amount, setAmount] = useState('100');
  const [slInput, setSlInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [note, setNote] = useState('');
  const [balDraft, setBalDraft] = useState(String(startingBalanceUsd));
  const [msg, setMsg] = useState<string | null>(null);

  const coins = useMemo(() => {
    return (ovQ.data?.coins ?? []).map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      return { ...c, price: isNum(t.price) ? t.price : c.price };
    });
  }, [ovQ.data, tickers]);

  const priceOf = (sym: string) =>
    tickers[sym]?.price ?? coins.find((c) => c.symbol === sym)?.price ?? null;

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    const fullSym = sym.endsWith('USDT') ? sym : `${sym}USDT`;
    const liveP = priceOf(fullSym);
    const amt = Number(amount);
    if (!liveP || liveP <= 0) {
      setMsg('تعذر العثور على سعر حي للزوج ده على Binance.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0 || amt > stats.cashUsd) {
      setMsg(`اكتب مبلغ صحيح متاح في الكاش الورقي (المتاح: ${fmtUsd(stats.cashUsd)}).`);
      return;
    }
    await openTrade({
      symbol: fullSym,
      base: fullSym.replace(/USDT$/, ''),
      amountUsd: amt,
      entryPrice: liveP,
      stopLoss: slInput.trim() ? Number(slInput) : null,
      takeProfit: tpInput.trim() ? Number(tpInput) : null,
      note,
      strategyVersion: 'OR-v4.0',
    });
    setSlInput('');
    setTpInput('');
    setNote('');
    setMsg(`تم فتح صفقة ورقية لـ ${fullSym} بسعر ${fmtPrice(liveP)} وتوثيقها ببصمة SHA-256. ✓`);
    window.setTimeout(() => setMsg(null), 3500);
  };

  const csvCell = (val: unknown) => {
    const s = String(val ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const exportCsv = () => {
    const header = 'id,symbol,status,opened_at,closed_at,amount_usd,entry,exit,fee_usd,pnl_usd,pnl_pct,strategy_version,prev_hash,entry_hash,note';
    const rows = trades.map((t) =>
      [
        t.id, t.symbol, t.status, t.openedAt, t.closedAt ?? '',
        t.amountUsd, t.entryPrice, t.exitPrice ?? '', t.feeUsd,
        t.realizedPnlUsd ?? '', t.realizedPnlPct ?? '',
        t.strategyVersion ?? 'OR-v4', t.prevHash ?? '', t.entryHash ?? '', t.note ?? '',
      ].map(csvCell).join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `felo-paper-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const unrealizedPnl = trades
    .filter((t) => t.status === 'OPEN')
    .reduce((sum, t) => {
      const lp = priceOf(t.symbol) ?? t.entryPrice;
      const val = (t.amountUsd / t.entryPrice) * lp;
      return sum + (val - t.amountUsd - t.feeUsd);
    }, 0);

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>🧪 التداول الورقي وسجل الصفقات (Paper Trading)</h1>
          <p className="muted small">
            اختبر الاستراتيجيات بفلوس افتراضية وأسعار Binance الحية + عمولة 0.2% وانزلاق 0.1% — سلسلة Append-Only ببصمة SHA-256.
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={exportCsv} disabled={!trades.length}>
          ⬇️ تصدير CSV
        </button>
      </div>

      {/* Hash-chain integrity banner with honest client-side disclosure */}
      <div className={`card ${chainValid.ok ? '' : 'felo-warn-banner'}`} style={{ padding: '10px 14px' }}>
        <div className="small">
          <b>{chainValid.ok ? '🔒 سلامة السجل (SHA-256):' : '⚠️ تنبيه سلامة السجل:'}</b> {chainValid.note}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">الكاش الورقي المتاح</div>
          <div className="stat-val num">{fmtUsd(stats.cashUsd)}</div>
          <div className="small muted">مفتوح: {fmtUsd(stats.openCapitalUsd)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">الربح المحقق / غير المحقق</div>
          <div className={`stat-val num ${stats.realizedPnlUsd + unrealizedPnl >= 0 ? 'up' : 'down'}`}>
            {fmtUsd(stats.realizedPnlUsd, true)}
          </div>
          <div className="small muted">
            مفتوح: <span className={unrealizedPnl >= 0 ? 'up' : 'down'}>{fmtUsd(unrealizedPnl, true)}</span>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">نسبة النجاح / PF</div>
          <div className="stat-val num">
            {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(1)}%` : '—'}
          </div>
          <div className="small muted">
            Profit Factor: <b className="num">{stats.profitFactor}</b> ({stats.winCount}W / {stats.lossCount}L)
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">أقصى تراجع (Max DD)</div>
          <div className="stat-val num down">-{stats.maxDdPct}%</div>
          <div className="small muted">{stats.closedCount} صفقة مغلقة</div>
        </div>
      </div>

      {/* Starting balance */}
      <div className="card pf-budget-card">
        <div className="pf-budget-row">
          <div className="small muted">رأس المال الافتراضي للبداية</div>
          <div className="pf-budget-edit">
            <input
              type="number"
              className="search num"
              value={balDraft}
              onChange={(e) => setBalDraft(e.target.value)}
            />
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setStartingBalance(Number(balDraft))}
            >
              تحديث
            </button>
          </div>
        </div>
      </div>

      {/* Open Paper Trade Form */}
      <form className="card" onSubmit={handleOpen}>
        <h3 style={{ marginTop: 0 }}>فتح صفقة Spot ورقية جديدة</h3>
        <div className="felo-risk-grid">
          <label className="felo-field">
            <span className="small muted">الزوج (مثلاً SOLUSDT)</span>
            <input
              className="search num"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              list="paper-coins"
            />
            <datalist id="paper-coins">
              {coins.slice(0, 120).map((c) => (
                <option key={c.symbol} value={c.symbol} />
              ))}
            </datalist>
          </label>
          <label className="felo-field">
            <span className="small muted">المبلغ (USDT)</span>
            <input type="number" step="any" className="search num" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">Stop Loss (اختياري)</span>
            <input type="number" step="any" className="search num" value={slInput} onChange={(e) => setSlInput(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">Take Profit (اختياري)</span>
            <input type="number" step="any" className="search num" value={tpInput} onChange={(e) => setTpInput(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">سبب الدخول (Journal)</span>
            <input className="search" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: إجماع OR v3 +4%" />
          </label>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
          <button type="submit" className="btn primary small">
            + فتح صفقة ورقية الآن
          </button>
          {priceOf(symbol.endsWith('USDT') ? symbol : `${symbol}USDT`) && (
            <span className="small muted num">
              السعر الحي: {fmtPrice(priceOf(symbol.endsWith('USDT') ? symbol : `${symbol}USDT`))}
            </span>
          )}
        </div>
        {msg && <div className="info-banner" style={{ marginTop: 10 }}>{msg}</div>}
      </form>

      {/* Immutable Trade Journal */}
      <section className="card">
        <div className="felo-sec-head">
          <h3 style={{ margin: 0 }}>📓 سجل الصفقات الورقية ({trades.length})</h3>
          {trades.length > 0 && (
            <button type="button" className="btn ghost small down" onClick={resetLedger}>
              مسح السجل بالكامل
            </button>
          )}
        </div>
        {!trades.length ? (
          <div className="empty">مفيش صفقات ورقية لسه — افتح أول صفقة لتجربة أدائك بدون مخاطرة حقيقية.</div>
        ) : (
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  <th>الزوج</th>
                  <th>الحالة</th>
                  <th>دخول → خروج / حي</th>
                  <th>المبلغ</th>
                  <th>الربح/الخسارة الصافي</th>
                  <th>السبب / الوقت</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((t) => {
                  const liveP = priceOf(t.symbol) ?? t.entryPrice;
                  const openPnlUsd = ((t.amountUsd / t.entryPrice) * liveP) - t.amountUsd - t.feeUsd;
                  const openPnlPct = (openPnlUsd / t.amountUsd) * 100;
                  const pnlUsd = t.status === 'CLOSED' ? (t.realizedPnlUsd ?? 0) : openPnlUsd;
                  const pnlPct = t.status === 'CLOSED' ? (t.realizedPnlPct ?? 0) : openPnlPct;
                  return (
                    <tr key={t.id}>
                      <td className="num"><b>{t.base}/USDT</b></td>
                      <td>
                        <span className={`sig-badge ${t.status === 'OPEN' ? 'sig-hold' : pnlUsd >= 0 ? 'sig-buy' : 'sig-sell'}`}>
                          {t.status === 'OPEN' ? 'مفتوحة' : 'مغلقة 🔒'}
                        </span>
                      </td>
                      <td className="num small">
                        {fmtPrice(t.entryPrice)} → {fmtPrice(t.status === 'CLOSED' ? t.exitPrice : liveP)}
                      </td>
                      <td className="num">{fmtUsd(t.amountUsd)}</td>
                      <td className={`num ${pnlUsd >= 0 ? 'up' : 'down'}`}>
                        {fmtUsd(pnlUsd, true)} (<Pct v={pnlPct} />)
                      </td>
                      <td className="small muted">
                        {t.note || '—'} • {fmtTime(t.openedAt, false)}
                      </td>
                      <td>
                        {t.status === 'OPEN' ? (
                          <button
                            type="button"
                            className="btn ghost small down"
                            onClick={() => closeTrade(t.id, liveP)}
                          >
                            إغلاق بالسعر الحي
                          </button>
                        ) : (
                          <span className="small muted">ثابت</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
