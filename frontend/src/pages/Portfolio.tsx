import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, History, Link2, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Unplug, Upload, Wallet } from 'lucide-react';
import { useCentralBrain } from '../core/centralBrain';
import { ActionTag, CoinMark, Delta, Fresh, PairName, matches } from '../components/DeskUI';
import { fmtNum, fmtPrice, fmtTime, pnlClass } from '../format';
import { usable } from '../live/quotes';
import { roundDec } from '../core/decimal';
import { projection } from '../edge/scenarios';
import type { PortfolioPosition } from '../core/types';

function Holding({ pos }: { pos: PortfolioPosition }) {
  const b = useCentralBrain(),
    en = b.lang === 'en';
  const [sale, setSale] = useState(false),
    [exit, price] = useState(''),
    [share, size] = useState('100');
  const [editingEntry, setEditingEntry] = useState(false),
    [customEntry, setCustomEntry] = useState(String(pos.entryPrice));
  const p = b.prices[pos.symbol],
    d = b.decisions[pos.symbol];
  const view = b.portfolioSummary.positionViews.find((v) => v.id === pos.id)!;
  const fc =
    usable(p) && !b.aiStatus?.metrics?.drift_alert
      ? projection(
          b.coins.find((c) => c.symbol === pos.symbol),
          24,
        )
      : null;
  const net = view.pnl.netPnlUsd;
  return (
    <article className="panel holding">
      <div className="desk-between">
        <Link to={'/coin/' + pos.symbol} className="desk-group">
          <CoinMark base={pos.base} />
          <PairName base={pos.base} />
        </Link>
        <ActionTag d={d} en={en} />
      </div>
      {pos.costBasisUnknown && (
        <p className="late" style={{ margin: '8px 0 4px', fontSize: 13 }}>
          {en
            ? 'Purchase price unavailable from Binance USDT trade history (e.g. deposited). Set your entry price for accurate P&L.'
            : 'سعر الشراء غير متاح من سجل تداول USDT على Binance (مثلاً إيداع أو تحويل). حدّد متوسط سعر الشراء لحساب ربح دقيق.'}
        </p>
      )}
      <div className="personal-grid">
        <div>
          {en ? 'Quantity' : 'الكمية'}
          <b dir="ltr">{fmtNum(pos.qty, 8)}</b>
        </div>
        <div>
          {en ? 'Entry' : 'سعر الدخول'}
          <b dir="ltr">{pos.costBasisUnknown ? (en ? 'Unknown' : 'غير محدد') : fmtPrice(pos.entryPrice)}</b>
        </div>
        <div>
          {en ? 'Last price' : 'آخر سعر'}
          <b dir="ltr">{fmtPrice(p?.lastPrice)}</b>
        </div>
        <div>
          {en ? 'Initial cost' : 'التكلفة'}
          <b dir="ltr">{pos.costBasisUnknown ? '—' : fmtNum(pos.amountUsd)}</b>
        </div>
        <div>
          {en ? 'Net value' : 'صافي القيمة'}
          <b dir="ltr">{p ? fmtNum(view.pnl.netValueUsd) : '—'}</b>
        </div>
        <div>
          {en ? 'Net P&L' : 'صافي الربح والخسارة'}
          <b dir="ltr">
            {pos.costBasisUnknown ? (
              '—'
            ) : (
              <>
                <span className={pnlClass(net)}>{p ? fmtNum(net) : '—'}</span>{' '}
                {p && <Delta value={view.pnl.netPnlPct} />}
              </>
            )}
          </b>
        </div>
        <div>
          {en ? '24h projection' : 'توقع سعر 24س'}
          <b dir="ltr">{fmtPrice(fc?.price)}</b>
        </div>
        <div>
          {en ? 'Portfolio weight' : 'وزن المركز'}
          <b dir="ltr">
            {p && b.portfolioSummary.totalEquityUsd > 0
              ? fmtNum((100 * view.pnl.netValueUsd) / b.portfolioSummary.totalEquityUsd, 1) + '%'
              : '—'}
          </b>
        </div>
      </div>
      <div className="desk-between wrap">
        <Fresh p={p} en={en} />
        <div className="desk-group wrap">
          <Link className="desk-text-link" to={'/coin/' + pos.symbol}>
            {en ? 'Analysis' : 'التحليل'}
          </Link>
          {pos.costBasisUnknown && (
            <button
              className="btn ghost"
              onClick={() => {
                setCustomEntry(p && usable(p) ? String(p.lastPrice) : String(pos.entryPrice));
                setEditingEntry(!editingEntry);
              }}
            >
              {en ? 'Set entry' : 'تحديد سعر الشراء'}
            </button>
          )}
          <button
            className="btn ghost"
            onClick={() => {
              price(usable(p) ? String(p.lastPrice) : '');
              setSale(!sale);
            }}
          >
            {en ? 'Record sale' : 'تسجيل بيع'}
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              if (
                window.confirm(
                  en
                    ? 'Remove this entry without recording a sale?'
                    : 'تحذف المركز من السجل اليدوي بدون تسجيل بيع؟',
                )
              )
                b.removePosition(pos.id);
            }}
          >
            {en ? 'Remove' : 'حذف'}
          </button>
        </div>
      </div>
      {editingEntry && (
        <form
          className="desk-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (+customEntry > 0) {
              b.updatePositionEntryPrice(pos.id, +customEntry);
              setEditingEntry(false);
            }
          }}
        >
          <label>
            {en ? 'Average buy price (USDT)' : 'متوسط سعر الشراء الفعلي (USDT)'}
            <input
              type="number"
              step="any"
              min="0.00000001"
              value={customEntry}
              onChange={(e) => setCustomEntry(e.target.value)}
              required
            />
          </label>
          <button className="desk-primary">{en ? 'Save entry' : 'حفظ السعر'}</button>
        </form>
      )}
      {sale && (
        <form
          className="desk-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (+exit > 0 && +share >= 5 && +share <= 100 && roundDec((pos.amountUsd * +share) / 100, 2) > 0) {
              b.executePartialSell(pos.id, +share / 100, +exit);
              setSale(false);
            }
          }}
        >
          <label>
            {en ? 'Executed price' : 'سعر البيع الفعلي'}
            <input
              type="number"
              step="any"
              min="0.00000001"
              value={exit}
              onChange={(e) => price(e.target.value)}
              required
            />
          </label>
          <label>
            {en ? 'Sold %' : 'نسبة البيع %'}
            <input type="number" min={5} max={100} value={share} onChange={(e) => size(e.target.value)} required />
          </label>
          <button className="desk-primary">{en ? 'Save sale' : 'تأكيد التسجيل'}</button>
        </form>
      )}
    </article>
  );
}

export function Portfolio() {
  const b = useCentralBrain(),
    en = b.lang === 'en',
    pf = b.portfolioSummary,
    ledger = b.portfolio;
  const [mode, setMode] = useState('budget'),
    [cash, setCash] = useState(String(ledger.budget));
  const [currency, display] = useState('USDT');
  const [q, setQ] = useState('BTC'),
    [amt, setAmt] = useState(''),
    [entry, price] = useState('');
  const [message, notify] = useState('');
  const [adding, toggle] = useState(!ledger.positions.length);
  const rates: Record<string, number> = { USDT: 1, USD: 1 };
  if (b.usdcPeg && usable(b.prices.USDCUSDT)) rates.USDC = 1 / b.usdcPeg;
  for (const key of ['EUR', 'EGP']) {
    const v = b.macro?.fx_rates[key];
    if (v && v > 0) rates[key] = v;
  }
  const curr = rates[currency] ? currency : 'USDT';
  const balance = (n: number) => fmtNum(n * rates[curr]) + ' ' + curr;
  const sym = q.trim().toUpperCase().replace('/', '');
  const options = b.coins.filter((c) => matches(c.base, sym));
  const choice =
    b.coins.find((c) => c.base === sym || c.symbol === sym) ?? (options.length === 1 ? options[0] : null);
  const live = choice ? b.prices[choice.symbol] : null;
  const room = pf.investedUsd - ledger.depositsUsd + ledger.withdrawalsUsd - pf.realizedPnlUsd;
  const selected = b.primaryDecision;
  const invalid = () =>
    notify(
      en
        ? 'Check the values, available cash and the selected pair.'
        : 'راجع الأرقام والسيولة المتاحة واسم العملة.',
    );
  function save() {
    const n = roundDec(Number(cash), 2);
    if (!cash || n < 0 || (mode === 'budget' ? n < room : n === 0 || (mode === 'out' && n > pf.cashUsd)))
      return invalid();
    if (mode === 'budget') b.setBudget(n);
    else if (mode === 'in') b.recordDeposit(n);
    else b.recordWithdrawal(n);
    notify(en ? 'Balance updated.' : 'اتحدّث الرصيد اليدوي.');
    if (mode !== 'budget') setCash('');
  }
  function add() {
    const amount = roundDec(+amt, 2),
      px = entry ? +entry : live && usable(live) ? live.lastPrice : 0;
    if (!choice || amount <= 0 || amount > pf.cashUsd || roundDec(px, 8) <= 0) return invalid();
    b.addPosition({ symbol: choice.symbol, base: choice.base, amountUsd: amount, entryPrice: px });
    setAmt('');
    price('');
    notify(en ? 'Position recorded.' : 'اتسجل المركز في المحفظة.');
  }
  async function importFile(file?: File) {
    if (!file) return;
    const rows = (await file.text())
      .trim()
      .split(/\r?\n/)
      .filter((s) => s.trim() && !/^symbol,/i.test(s.trim()))
      .map((s) => {
        const [pair, amount, entry] = s.split(',').map((x) => x.trim());
        const base = pair.toUpperCase().replace(/USDT$/, '');
        return { base, symbol: base + 'USDT', amountUsd: roundDec(+amount, 2), entryPrice: roundDec(+entry, 8) };
      });
    if (
      !rows.length ||
      rows.length > 300 ||
      rows.some((r) => !b.coins.some((c) => c.symbol === r.symbol) || r.amountUsd <= 0 || r.entryPrice <= 0) ||
      roundDec(
        rows.reduce((t, r) => t + r.amountUsd, 0),
        2,
      ) > pf.cashUsd
    )
      return invalid();
    if (
      !window.confirm(
        (en ? 'Add these entries to your local portfolio? ' : 'تضيف المراكز دي للمحفظة اليدوية؟ ') + rows.length,
      )
    )
      return;
    rows.forEach((r) => b.addPosition(r));
    notify(en ? 'Imported successfully.' : 'اتضافت المراكز بنجاح.');
  }
  function exportFile() {
    const csv = [
      'symbol,amount_usd,entry_price',
      ...ledger.positions
        .filter((p) => /^[\p{L}\p{N}]+USDT$/u.test(p.symbol))
        .map((p) => [p.symbol, p.amountUsd, p.entryPrice].join(',')),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'felo-positions.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return (
    <div className="desk-page">
      <div className="desk-between desk-title">
        <h1>{en ? 'My portfolio' : 'محفظتي'}</h1>
        <Link className="btn ghost" to="/risk">
          <SlidersHorizontal size={16} />
          {en ? 'Risk settings' : 'إعدادات المخاطر'}
        </Link>
      </div>
      <section className="panel wallet-panel">
        <div className="desk-between">
          <h2>
            <Wallet />
            {b.localBinance.connected
              ? en
                ? 'Binance Spot balance (Local Read-Only)'
                : 'رصيد Binance Spot (قراءة فقط محلياً)'
              : en
                ? 'Manual balance'
                : 'رصيد يدوي'}
          </h2>
          <select aria-label="Currency" value={curr} onChange={(e) => display(e.target.value)}>
            {Object.keys(rates).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        <strong dir="ltr">{balance(pf.totalEquityUsd)}</strong>
        <div className="personal-grid">
          <div>
            {en ? 'Cash' : 'السيولة'}
            <b dir="ltr">{balance(pf.cashUsd)}</b>
          </div>
          <div>
            {en ? 'Crypto value' : 'قيمة العملات'}
            <b dir="ltr">{balance(pf.currentCryptoValUsd)}</b>
          </div>
          <div>
            {en ? 'Net P&L' : 'صافي الربح والخسارة'}
            <b dir="ltr">
              {balance(pf.totalPnlUsd)} <Delta value={pf.totalPnlPct} />
            </b>
          </div>
          <div>
            {en ? 'Realized' : 'الربح المحقق'}
            <b dir="ltr">{balance(pf.realizedPnlUsd)}</b>
          </div>
        </div>
        <p className="muted">
          {b.localBinance.connected ? (
            <>
              {en ? 'Synced from your local PC bridge (Read-Only). Last sync: ' : 'مُزامَن من جسر جهازك المحلي (قراءة فقط). آخر مزامنة: '}
              <bdi dir="ltr">{b.localBinance.lastSyncedAt ? fmtTime(b.localBinance.lastSyncedAt) : '—'}</bdi>
              {b.localBinance.lockedUsdt > 0 && (
                <>
                  {' · '}
                  {en ? 'Locked USDT: ' : 'USDT محجوز: '}
                  <bdi dir="ltr">{fmtNum(b.localBinance.lockedUsdt)}</bdi>
                </>
              )}
              .
            </>
          ) : en ? (
            'Local records only. Estimated costs included. No Binance account connection.'
          ) : (
            'الرصيد محفوظ على جهازك وبيشمل تقدير التكاليف. مفيش ربط بحساب Binance.'
          )}{' '}
          {curr !== 'USDT' && (en ? 'Conversion is approximate.' : 'التحويل تقريبي.')}
        </p>
        {ledger.positions.some((pos) => !usable(b.prices[pos.symbol])) && (
          <p className="late">
            {en
              ? 'Some valuations use a saved or entry price.'
              : 'بعض المراكز محسوبة بآخر سعر محفوظ أو بسعر الدخول لحد ما البيانات تتحدث.'}
          </p>
        )}
        <form
          className="desk-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label>
            {en ? 'Balance adjustment' : 'تعديل الرصيد'}
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setCash(e.target.value === 'budget' ? String(ledger.budget) : '');
              }}
            >
              <option value="budget">{en ? 'Starting capital' : 'رأس المال الأساسي'}</option>
              <option value="in">{en ? 'Deposit' : 'إيداع'}</option>
              <option value="out">{en ? 'Withdrawal' : 'سحب'}</option>
            </select>
          </label>
          <label>
            USDT
            <input
              type="number"
              min={0}
              step=".01"
              required
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
          </label>
          <button className="desk-primary">{en ? 'Save' : 'حفظ الرصيد'}</button>
        </form>
      </section>

      <section className="panel">
        <div className="desk-between wrap" style={{ gap: 10 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Link2 size={18} />
            {en ? 'Local Binance Sync (Read-Only on PC)' : 'ربط Binance محلي (قراءة فقط من جهازك)'}
          </h2>
          <span className={`sig-badge ${b.localBinance.connected ? 'sig-buy' : 'sig-hold'}`}>
            {b.localBinance.connected
              ? en
                ? 'Connected (Local)'
                : 'متصل محلياً'
              : en
                ? 'Manual Mode'
                : 'وضع يدوي'}
          </span>
        </div>
        <p className="muted" style={{ marginTop: 8, fontSize: 13, lineHeight: 1.6 }}>
          <ShieldCheck size={14} style={{ display: 'inline', verticalAlign: '-2px', marginInlineEnd: 5 }} />
          {en
            ? 'API keys live ONLY in your local PC .env file (Enable Reading only). Never entered in the browser, never stored in localStorage, and zero trading/withdrawal permissions.'
            : 'مفاتيح Binance بتتحط في ملف .env على جهازك فقط (صلاحية Enable Reading بس). ممنوع إدخالها في المتصفح أو حفظها في localStorage، وبدون أي صلاحية تداول أو سحب.'}
        </p>

        <div className="desk-group wrap" style={{ marginTop: 12, gap: 8 }}>
          <button
            type="button"
            className="btn primary"
            disabled={b.localBinance.syncing}
            onClick={async () => {
              const res = await b.syncLocalBinance(true);
              notify(res.message);
            }}
          >
            <RefreshCw size={15} />
            {b.localBinance.syncing
              ? en
                ? 'Syncing...'
                : 'جاري المزامنة...'
              : en
                ? 'Sync Now from Local Bridge'
                : 'مزامنة الآن من Binance المحلي'}
          </button>

          <label className="btn ghost" style={{ cursor: 'pointer', gap: 6 }}>
            <input
              type="checkbox"
              checked={b.localBinance.autoSync}
              onChange={(e) => b.setLocalAutoSync(e.target.checked)}
            />
            {en ? 'Auto-sync (60s)' : 'تحديث تلقائي كل 60 ثانية'}
          </label>

          {b.localBinance.connected && (
            <button
              type="button"
              className="btn ghost"
              onClick={async () => {
                await b.disconnectLocalBinance();
                notify(en ? 'Disconnected local Binance sync.' : 'تم فصل الربط المحلي والعودة للوضع اليدوي.');
              }}
            >
              <Unplug size={15} />
              {en ? 'Disconnect' : 'فصل الربط'}
            </button>
          )}
        </div>

        {b.localBinance.permissionsWarning && (
          <p className="late" style={{ marginTop: 10, fontSize: 13 }}>
            ⚠️ {b.localBinance.permissionsWarning}
          </p>
        )}
        {b.localBinance.lastError && (
          <p className="down" style={{ marginTop: 10, fontSize: 13 }}>
            {b.localBinance.lastError}
          </p>
        )}
        {b.localBinance.missingCostAssets.length > 0 && (
          <p className="late" style={{ marginTop: 8, fontSize: 13 }}>
            {en
              ? `Missing USDT buy history for: ${b.localBinance.missingCostAssets.join(', ')}. Use "Set entry" on each card below.`
              : `عملات بدون سجل شراء USDT (مثلاً إيداع): ${b.localBinance.missingCostAssets.join('، ')}. اضغط "تحديد سعر الشراء" على كارت العملة تحت.`}
          </p>
        )}

        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
            {en ? 'How to start the local PC bridge (3 steps)' : 'إزاي تشغّل الربط على جهازك في 3 خطوات؟'}
          </summary>
          <div className="muted" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.8 }}>
            <ol style={{ paddingInlineStart: 20, margin: 0 }}>
              <li>
                {en
                  ? 'On Binance API Management, create an API key with ONLY "Enable Reading" checked (keep Trading, Withdrawals, Transfers OFF) and restrict to your IP.'
                  : 'في Binance (API Management) اعمل مفتاح جديد وفعّل «Enable Reading» فقط (سيب التداول والسحب والتحويل مقفولين) ويفضل تقييده بـ IP جهازك.'}
              </li>
              <li>
                {en ? 'Copy ' : 'انسخ الملف '}
                <bdi dir="ltr"><code>backend/env.example</code></bdi>
                {en ? ' to ' : ' باسم '}
                <bdi dir="ltr"><code>.env</code></bdi>
                {en ? ' in the repo folder and paste your Read-Only key & secret there.' : ' في مجلد المشروع وحط المفتاح جواه (الملف مستبعد من GitHub تلقائياً).'}
              </li>
              <li>
                {en ? 'Run on your computer: ' : 'شغّل الأمر ده على جهازك: '}
                <bdi dir="ltr"><code>python scripts/start_binance_sync.py</code></bdi>
                {en ? ' then click "Sync Now" above.' : ' وبعدها اضغط «مزامنة الآن» فوق.'}
              </li>
            </ol>
            <div style={{ marginTop: 8 }}>
              {en ? 'Local bridge address (loopback only): ' : 'عنوان الجسر المحلي (جهازك فقط): '}
              <bdi dir="ltr"><code>{b.localBinance.bridgeUrl}</code></bdi>
            </div>
          </div>
        </details>
      </section>
      <div className="desk-between wrap">
        <h2>
          {en ? 'Open positions' : 'المراكز المفتوحة'} ({ledger.positions.length})
        </h2>
        <div className="desk-group wrap">
          <button className="btn ghost" onClick={exportFile} disabled={!ledger.positions.length}>
            <Download size={16} />
            CSV
          </button>
          <button className="btn primary" onClick={() => toggle(!adding)}>
            <Plus size={17} />
            {en ? 'Record purchase' : 'تسجيل شراء'}
          </button>
        </div>
      </div>
      {adding && (
        <section className="panel">
          <form
            className="desk-form"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <label>
              {en ? 'Coin' : 'العملة'}
              <input
                list="pairs"
                required
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  price('');
                }}
              />
              <datalist id="pairs">
                {options.slice(0, 40).map((c) => (
                  <option key={c.symbol} value={c.base} />
                ))}
              </datalist>
            </label>
            <label>
              {en ? 'Amount' : 'المبلغ'} (USDT)
              <input
                type="number"
                step=".01"
                min=".01"
                required
                value={amt}
                onChange={(e) => setAmt(e.target.value)}
              />
            </label>
            <label>
              {en ? 'Entry price' : 'سعر الدخول'}
              <input
                type="number"
                min="0.00000001"
                step="any"
                value={entry}
                onChange={(e) => price(e.target.value)}
                placeholder={live && usable(live) ? fmtPrice(live.lastPrice) : '—'}
              />
            </label>
            <button className="desk-primary">{en ? 'Add position' : 'إضافة للمحفظة'}</button>
          </form>
          <p className="muted">
            {en ? 'A blank entry uses the current quote.' : 'سيب سعر الدخول فاضي لاستخدام السعر الحالي.'}
          </p>
          <div className="desk-group wrap">
            <label className="btn ghost">
              <Upload size={15} />
              {en ? 'Import CSV' : 'استيراد CSV'}
              <input
                type="file"
                accept=".csv"
                hidden
                onChange={(e) => {
                  void importFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            <bdi dir="ltr" className="muted desk-tiny">
              symbol,amount_usd,entry_price
            </bdi>
          </div>
        </section>
      )}
      {message && (
        <div className="panel desk-between" role="status">
          {message}
          <button className="desk-icon" onClick={() => notify('')}>
            ×
          </button>
        </div>
      )}
      {ledger.positions.map((p) => (
        <Holding key={p.id} pos={p} />
      ))}
      {selected && (
        <section className="panel">
          <div className="desk-between">
            <h2>{en ? 'Portfolio review' : 'مراجعة المحفظة'}</h2>
            <ActionTag d={selected} en={en} />
          </div>
          <p>
            <PairName base={selected.base} /> · {selected.riskVetoReason ?? selected.reasons[0]}
          </p>
          {selected.action === 'BUY' && (
            <p>
              {en ? 'Proposed size' : 'قيمة الشراء المقترحة'} <bdi>{balance(selected.recommendedAmountUsd)}</bdi> ·{' '}
              {en ? 'Remaining cash' : 'السيولة المتبقية'}{' '}
              <bdi>{balance(pf.cashUsd - selected.recommendedAmountUsd)}</bdi>
            </p>
          )}
          <Link className="desk-text-link" to={'/coin/' + selected.symbol}>
            {en ? 'View analysis' : 'تفاصيل القرار'}
          </Link>
        </section>
      )}
      <section className="panel">
        <h2>
          <History />
          {en ? 'Local activity' : 'سجل العمليات اليدوية'}
        </h2>
        {!ledger.executions.length && (
          <p className="muted">{en ? 'No activity yet.' : 'لسه مفيش عمليات مسجّلة.'}</p>
        )}
        {ledger.executions.slice(0, 50).map((r, i) => (
          <div className="desk-between frame-row wrap" key={r.id + i}>
            <bdi>
              {r.type} {r.symbol}
            </bdi>
            <bdi>{fmtNum(r.amountUsd)} USDT</bdi>
            <bdi className="muted">{fmtTime(r.timestamp)}</bdi>
          </div>
        ))}
      </section>
    </div>
  );
}
