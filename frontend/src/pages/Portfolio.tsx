import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, Loading, Pct, SignalBadge } from '../components/ui';
import { computeCoinForecasts } from '../edge/forecasts';
import { fmtPrice, isNum } from '../format';
import { usePolling } from '../hooks/usePolling';
import { usePortfolio } from '../hooks/usePortfolio';
import { useTickers } from '../live/LiveContext';
import type { CoinRow } from '../types';

const NAME_ALIASES: Record<string, string> = {
  CHAINBASE: 'C',
  BITCOIN: 'BTC',
  ETHEREUM: 'ETH',
  ETHER: 'ETH',
  SOLANA: 'SOL',
  RIPPLE: 'XRP',
  CARDANO: 'ADA',
  DOGECOIN: 'DOGE',
  POLKADOT: 'DOT',
  CHAINLINK: 'LINK',
  AVALANCHE: 'AVAX',
  TONCOIN: 'TON',
  POLYGON: 'POL',
  MATIC: 'POL',
  ARBITRUM: 'ARB',
  OPTIMISM: 'OP',
  SHIBA: 'SHIB',
  WORLDCOIN: 'WLD',
  APTOS: 'APT',
  CELESTIA: 'TIA',
  FETCH: 'FET',
  JUPITER: 'JUP',
  UNISWAP: 'UNI',
  LITECOIN: 'LTC',
  BINANCE: 'BNB',
  STELLAR: 'XLM',
  HEDERA: 'HBAR',
  TRON: 'TRX',
  PEPE: 'PEPE',
  FLOKI: 'FLOKI',
  BONK: 'BONK',
  SUI: 'SUI',
};

function fmtUsd(v: number | null | undefined, signed = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function Portfolio() {
  const { budget, positions, setBudget, addPosition, removePosition } = usePortfolio();
  const { data, error, loading, refresh } = usePolling(api.overview, 30_000);
  const tickers = useTickers();

  const [symQuery, setSymQuery] = useState('');
  const [selectedSym, setSelectedSym] = useState('BTCUSDT');
  const [amountInput, setAmountInput] = useState('250');
  const [entryInput, setEntryInput] = useState('');
  const [budgetDraft, setBudgetDraft] = useState(String(budget));
  const [msg, setMsg] = useState<string | null>(null);

  // Merge live Binance WS tickers into coin list
  const coins = useMemo(() => {
    const base = data?.coins ?? [];
    return base.map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      return {
        ...c,
        price: isNum(t.price) ? t.price : c.price,
        change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
        quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
      };
    });
  }, [data, tickers]);

  const coinMap = useMemo(() => {
    const m = new Map<string, CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }>();
    for (const c of coins) m.set(c.symbol, { ...c, fc: computeCoinForecasts(c) });
    return m;
  }, [coins]);

  // Best rotation target (live BUY coin not already heavily held, highest optimalPct)
  const bestRotation = useMemo(() => {
    const heldSet = new Set(positions.map((p) => p.symbol));
    const candidates = [...coinMap.values()]
      .filter((c) => c.fc.actionGroup === 'BUY' && !heldSet.has(c.symbol) && c.fc.h1.pct > 0 && c.fc.d1.pct > 0)
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct);
    if (candidates.length > 0) return candidates[0];
    // Fallback: best BUY overall even if already held
    const anyBuy = [...coinMap.values()]
      .filter((c) => c.fc.actionGroup === 'BUY')
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct);
    return anyBuy[0] ?? null;
  }, [coinMap, positions]);

  const filteredChoices = useMemo(() => {
    const raw = symQuery.trim().toUpperCase();
    if (!raw) return coins.slice(0, 30);
    const alias = NAME_ALIASES[raw];
    const exact = alias ? coins.filter((c) => c.base === alias || c.symbol === `${alias}USDT`) : [];
    const partial = coins.filter(
      (c) =>
        (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
        c.symbol.includes(raw) ||
        (c.base ?? '').toUpperCase().includes(raw),
    );
    return (exact.length ? exact : partial).slice(0, 20);
  }, [coins, symQuery]);

  // Aggregate live P&L across all positions
  const summary = useMemo(() => {
    let invested = 0;
    let currentValue = 0;
    let est1hUsd = 0;
    let est24hUsd = 0;
    let riskSlUsd = 0;
    const enriched = positions.map((p) => {
      const c = coinMap.get(p.symbol);
      const livePrice = c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const value = qty * livePrice;
      const pnlUsd = value - p.amountUsd;
      const pnlPct = p.amountUsd > 0 ? (pnlUsd / p.amountUsd) * 100 : 0;
      const fc = c?.fc;
      const est1h = fc ? (value * fc.h1.pct) / 100 : 0;
      const est24h = fc ? (value * fc.d1.pct) / 100 : 0;
      const slPct = 3.5; // practical capital protection stop
      const slLoss = (value * slPct) / 100;

      invested += p.amountUsd;
      currentValue += value;
      est1hUsd += est1h;
      est24hUsd += est24h;
      riskSlUsd += slLoss;

      // Decisive action verdict for this position
      const group = fc?.actionGroup ?? 'WAIT';
      let verdict: { action: 'EXIT' | 'HOLD' | 'STAY'; label: string; cls: string; advice: string };
      if (group === 'SELL') {
        const dest = bestRotation
          ? `الأفضل تخرج وتحوّل لـ ${bestRotation.base}/USDT (توقع 24س ${bestRotation.fc.d1.pct >= 0 ? '+' : ''}${bestRotation.fc.d1.pct.toFixed(1)}%) أو تريح في USDT كاش.`
          : 'السوق ضعيف — الأفضل تخرج وتقعد في USDT (كاش) لحماية رأس مالك.';
        verdict = { action: 'EXIT', label: 'اخرج بسرعة 🔴', cls: 'sig-sell', advice: dest };
      } else if (group === 'BUY') {
        verdict = {
          action: 'STAY',
          label: 'كمّل واحتفظ 🟢',
          cls: 'sig-buy',
          advice: `العملة لسه في مسار إيجابي (${fc ? `${fc.optimalPct.toFixed(0)}%` : '—'}) — خليك ماسكها مع وقف حماية -3.5%.`,
        };
      } else {
        verdict = {
          action: 'HOLD',
          label: 'استنى وراقب 🟡',
          cls: 'sig-hold',
          advice: `الزخم متوازن دلوقتي — استنى إشارة أوضح قبل ما تزود أو تخرج${pnlPct <= -4 ? ' (وانتبه لو زاد الهبوط)' : ''}.`,
        };
      }

      return { ...p, c, livePrice, qty, value, pnlUsd, pnlPct, est1h, est24h, slLoss, verdict };
    });

    const totalPnl = currentValue - invested;
    const totalPnlPct = invested > 0 ? (totalPnl / invested) * 100 : 0;
    const cashUsd = Math.max(0, budget - invested);
    return { invested, currentValue, totalPnl, totalPnlPct, cashUsd, est1hUsd, est24hUsd, riskSlUsd, enriched };
  }, [positions, coinMap, budget, bestRotation]);

  const handleSaveBudget = () => {
    const val = Number(budgetDraft);
    if (!Number.isFinite(val) || val < 0) return;
    setBudget(val);
    setMsg(`تم حفظ ميزانيتك: ${fmtUsd(val)}`);
    window.setTimeout(() => setMsg(null), 2500);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMsg('اكتب مبلغ صحيح بالدولار أكبر من 0.');
      return;
    }
    const c = coinMap.get(selectedSym);
    const liveP = c?.price ?? 0;
    const parsedEntry = entryInput.trim() ? Number(entryInput) : liveP;
    if (!Number.isFinite(parsedEntry) || parsedEntry <= 0) {
      setMsg('استنى تحميل السعر الحي أو اكتب سعر الشراء يدوياً.');
      return;
    }
    addPosition({
      symbol: selectedSym,
      base: c?.base || selectedSym.replace(/USDT$/, ''),
      amountUsd: amt,
      entryPrice: parsedEntry,
    });
    setEntryInput('');
    setMsg(`تمت إضافة ${c?.base || selectedSym} بمبلغ ${fmtUsd(amt)} ✓`);
    window.setTimeout(() => setMsg(null), 3000);
  };

  const chosenCoin = coinMap.get(selectedSym);
  const rotationBudget = summary.cashUsd > 0 ? summary.cashUsd : budget;

  return (
    <div className="page pf-page">
      <div className="page-head">
        <div>
          <h1>محفظتي ومستشار التنقّل الذكي</h1>
          <p className="muted small">
            محفوظة على موبايلك فقط بخصوصية كاملة — بتحسبلك ربحك وخسارتك لايف من Binance وتقولك: تخرج ولا تستنى، وتروح لـ USDT ولا عملة تانية بتجري!
          </p>
        </div>
      </div>

      {error && !data && <ErrorBox error={error} onRetry={refresh} />}
      {loading && !data && <Loading text="بنحمّل الأسعار الحية من Binance..." />}

      {/* Budget input */}
      <div className="card pf-budget-card">
        <div className="pf-budget-row">
          <div>
            <div className="small muted">إجمالي ميزانيتك (USDT)</div>
            <div className="pf-budget-val num">{fmtUsd(budget)}</div>
          </div>
          <div className="pf-budget-edit">
            <input
              type="number"
              min="0"
              step="50"
              value={budgetDraft}
              onChange={(e) => setBudgetDraft(e.target.value)}
              className="search num"
              aria-label="الميزانية بالدولار"
            />
            <button type="button" className="btn primary small" onClick={handleSaveBudget}>
              حفظ
            </button>
          </div>
        </div>
      </div>

      {/* Live P&L Summary Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">المستثمر الآن</div>
          <div className="stat-val num">{fmtUsd(summary.invested)}</div>
          <div className="small muted">كاش متاح: <b className="num">{fmtUsd(summary.cashUsd)}</b></div>
        </div>
        <div className="stat-card">
          <div className="stat-label">الربح / الخسارة الآن</div>
          <div className={`stat-val num ${summary.totalPnl >= 0 ? 'up' : 'down'}`}>
            {fmtUsd(summary.totalPnl, true)}
          </div>
          <div className="small">
            <Pct v={summary.totalPnlPct} />
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">متوقع خلال 24س</div>
          <div className={`stat-val num ${summary.est24hUsd >= 0 ? 'up' : 'down'}`}>
            {fmtUsd(summary.est24hUsd, true)}
          </div>
          <div className="small muted">خلال 1س: <b className="num">{fmtUsd(summary.est1hUsd, true)}</b></div>
        </div>
        <div className="stat-card">
          <div className="stat-label">أقصى خسارة بالوقف</div>
          <div className="stat-val num down">{fmtUsd(-summary.riskSlUsd, true)}</div>
          <div className="small muted">عند وقف -3.5%</div>
        </div>
      </div>

      {/* Smart Rotation Advisor */}
      <section className={`card pf-rotation ${bestRotation ? 'adv-buy' : 'adv-wait'}`}>
        <div className="pf-rot-eyebrow">🧭 توصية التنقّل الذكي لفلوسك دلوقتي</div>
        {bestRotation ? (
          <>
            <h2 className="pf-rot-title">
              أحسن عملة بتجري وطالعة الآن: <span className="num">{bestRotation.base}/USDT</span>{' '}
              <span className="sig-badge sig-buy">شراء {bestRotation.fc.optimalPct.toFixed(0)}%</span>
            </h2>
            <p className="muted small" style={{ margin: '6px 0 10px' }}>
              لو معاك <b>{fmtUsd(rotationBudget)}</b> متاحة أو خرجت من عملة خاسرة:
              {' '}المتوقع خلال <b>1س</b>:{' '}
              <b className={`num ${bestRotation.fc.h1.pct >= 0 ? 'up' : 'down'}`}>
                {fmtUsd((rotationBudget * bestRotation.fc.h1.pct) / 100, true)} ({bestRotation.fc.h1.pct.toFixed(2)}%)
              </b>
              {' '}• خلال <b>24س</b>:{' '}
              <b className={`num ${bestRotation.fc.d1.pct >= 0 ? 'up' : 'down'}`}>
                {fmtUsd((rotationBudget * bestRotation.fc.d1.pct) / 100, true)} ({bestRotation.fc.d1.pct.toFixed(2)}%)
              </b>
              {' '}• لو ضربت وقف حماية -3.5%:{' '}
              <b className="num down">{fmtUsd(-rotationBudget * 0.035, true)}</b>
            </p>
            <div className="pf-rot-actions">
              <Link to={`/coin/${bestRotation.symbol}`} className="btn primary small">
                افتح جراف {bestRotation.base} ←
              </Link>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setSelectedSym(bestRotation.symbol);
                  setSymQuery(bestRotation.base);
                  setAmountInput(String(Math.max(50, Math.round(rotationBudget))));
                  setEntryInput('');
                }}
              >
                + جهّزها في نموذج الإضافة
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="pf-rot-title">القرار الأذكى الآن: خليك في <span className="num">USDT</span> (كاش)</h2>
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              مفيش عملة حالياً بتحقق توافق شراء قوي عبر المدارس والـ AI؛ الاحتفاظ بفلوسك كـ USDT بيحميك من الهبوط (خسارة 0%).
            </p>
          </>
        )}
      </section>

      {/* Add Position Form */}
      <section className="card">
        <h3 style={{ marginBottom: 10 }}>➕ ضيف عملة انت حاطت فيها فلوسك</h3>
        <form onSubmit={handleAdd} className="pf-form">
          <div className="pf-form-grid">
            <label>
              <span className="small muted">ابحث عن العملة (بالرمز أو الاسم)</span>
              <input
                className="search"
                placeholder="BTC / SOL / Chainbase / C..."
                value={symQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSymQuery(val);
                  const raw = val.trim().toUpperCase();
                  if (raw) {
                    const alias = NAME_ALIASES[raw];
                    const hit = coins.find(
                      (c) =>
                        (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
                        c.base === raw ||
                        c.symbol === raw ||
                        c.symbol.includes(raw),
                    );
                    if (hit) setSelectedSym(hit.symbol);
                  }
                }}
              />
            </label>
            <label>
              <span className="small muted">العملة المختارة</span>
              <select
                className="search"
                style={{ color: 'var(--text)', background: 'var(--bg-input)' }}
                value={selectedSym}
                onChange={(e) => setSelectedSym(e.target.value)}
              >
                {!filteredChoices.some((c) => c.symbol === selectedSym) && (
                  <option value={selectedSym}>
                    {selectedSym.replace(/USDT$/, '')}/USDT
                  </option>
                )}
                {filteredChoices.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.base}/USDT — {fmtPrice(c.price)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="small muted">حطّيت كام دولار ($)</span>
              <input
                type="number"
                min="1"
                step="any"
                className="search num"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
              />
            </label>
            <label>
              <span className="small muted">سعر الشراء (اختياري)</span>
              <input
                type="number"
                min="0"
                step="any"
                className="search num"
                placeholder={chosenCoin?.price ? `الحي: ${fmtPrice(chosenCoin.price)}` : 'السعر الحي'}
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
              />
            </label>
          </div>
          <div className="chips" style={{ marginTop: 10 }}>
            {filteredChoices.length === 0 ? (
              <span className="small muted">
                مفيش عملة مطابقة لـ «{symQuery}» — جرّب رمز Binance زي <b className="num">C</b> (Chainbase) أو <b className="num">BTC</b> أو <b className="num">SOL</b>.
              </span>
            ) : (
              filteredChoices.slice(0, 8).map((c) => (
                <button
                  key={c.symbol}
                  type="button"
                  className={`chip ${selectedSym === c.symbol ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedSym(c.symbol);
                    setEntryInput('');
                  }}
                >
                  <b className="num">{c.base}</b>{' '}
                  <span className="num muted small">{fmtPrice(c.price)}</span>
                </button>
              ))
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <button type="submit" className="btn primary small">
              + إضافة لمحفظتي
            </button>
            {msg && <span className="small up">{msg}</span>}
          </div>
        </form>
      </section>

      {/* Positions List */}
      <section className="pf-list">
        <h3>📋 عملاتك الحالية ({summary.enriched.length})</h3>
        {summary.enriched.length === 0 ? (
          <div className="card empty">
            لسه ما ضفتش عملات — ضيف أي عملة حاطت فيها فلوسك فوق، وهقولك لايف تخرج بسرعة ولا تستنى، وتكسب/تخسر كام!
          </div>
        ) : (
          <div className="pf-cards">
            {summary.enriched.map((p) => (
              <div key={p.id} className="card pf-pos-card">
                <div className="pf-pos-head">
                  <div>
                    <div className="pf-pos-sym num">
                      {p.base}/USDT{' '}
                      {p.c?.signal && <SignalBadge signal={p.c.signal} />}
                    </div>
                    <div className="small muted num">
                      دخول {fmtPrice(p.entryPrice)} → الحي {fmtPrice(p.livePrice)} • الكمية{' '}
                      {p.qty.toFixed(p.qty >= 1 ? 3 : 5)}
                    </div>
                  </div>
                  <span className={`sig-badge ${p.verdict.cls}`} style={{ fontSize: '0.88rem', padding: '6px 12px' }}>
                    {p.verdict.label}
                  </span>
                </div>

                <div className="pf-pos-stats">
                  <div>
                    <span className="small muted">حطّيت / القيمة الآن</span>
                    <b className="num">
                      {fmtUsd(p.amountUsd)} → {fmtUsd(p.value)}
                    </b>
                  </div>
                  <div>
                    <span className="small muted">ربحك/خسارتك الآن</span>
                    <b className={`num ${p.pnlUsd >= 0 ? 'up' : 'down'}`}>
                      {fmtUsd(p.pnlUsd, true)} ({p.pnlPct >= 0 ? '+' : ''}
                      {p.pnlPct.toFixed(2)}%)
                    </b>
                  </div>
                  <div>
                    <span className="small muted">متوقع 1س / 24س</span>
                    <b className="num small">
                      <span className={p.est1h >= 0 ? 'up' : 'down'}>{fmtUsd(p.est1h, true)}</span>
                      {' / '}
                      <span className={p.est24h >= 0 ? 'up' : 'down'}>{fmtUsd(p.est24h, true)}</span>
                    </b>
                  </div>
                  <div>
                    <span className="small muted">أقصى خسارة (-3.5%)</span>
                    <b className="num down">{fmtUsd(-p.slLoss, true)}</b>
                  </div>
                </div>

                <p className="pf-pos-advice">{p.verdict.advice}</p>

                <div className="pf-pos-actions">
                  <Link to={`/coin/${p.symbol}`} className="btn ghost small">
                    افتح الجراف ←
                  </Link>
                  <button
                    type="button"
                    className="btn ghost small down"
                    onClick={() => removePosition(p.id)}
                  >
                    حذف
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
