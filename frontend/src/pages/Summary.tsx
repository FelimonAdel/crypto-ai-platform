import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { MarketClockCard } from '../components/MarketClockCard';
import { ErrorBox, Loading, Pct } from '../components/ui';
import { computeCoinForecasts } from '../edge/forecasts';
import { fmtPrice, isNum, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { usePortfolio } from '../hooks/usePortfolio';
import { useLive, useTickers } from '../live/LiveContext';
import type { AdvisorDecision, AiStatus, CoinRow } from '../types';

const QUICK_COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'SUI', 'DOGE', 'ALGO', 'C'];
const NAME_ALIASES: Record<string, string> = {
  CHAINBASE: 'C',
  BITCOIN: 'BTC',
  ETHEREUM: 'ETH',
  SOLANA: 'SOL',
  RIPPLE: 'XRP',
  CARDANO: 'ADA',
  DOGECOIN: 'DOGE',
  POLKADOT: 'DOT',
  CHAINLINK: 'LINK',
  AVALANCHE: 'AVAX',
  TONCOIN: 'TON',
  POLYGON: 'POL',
  ARBITRUM: 'ARB',
  OPTIMISM: 'OP',
  SHIBA: 'SHIB',
  WORLDCOIN: 'WLD',
};

function fmtUsd(v: number | null | undefined, signed = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function Summary() {
  const { advisor: liveAdvisor, conn } = useLive();
  const tickers = useTickers();
  const { positions, budget } = usePortfolio();

  const [pickedSym, setPickedSym] = useState<string | null>(null); // null = market-wide advisor
  const [coinSearch, setCoinSearch] = useState('');

  const advQ = usePolling<AdvisorDecision>(() => api.advisor(), 30_000, []);
  const ovQ = usePolling(() => api.overview(), 30_000, []);
  const aiQ = usePolling<AiStatus>(() => api.aiStatus(), 60_000, []);

  const adv =
    liveAdvisor && (!advQ.data || liveAdvisor.updated_at >= advQ.data.updated_at)
      ? liveAdvisor
      : advQ.data;

  // Merge live WS prices into coins
  const coins = useMemo(() => {
    return (ovQ.data?.coins ?? []).map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      return {
        ...c,
        price: isNum(t.price) ? t.price : c.price,
        change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
        quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
      };
    });
  }, [ovQ.data, tickers]);

  const coinMap = useMemo(() => {
    const m = new Map<string, CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }>();
    for (const c of coins) m.set(c.symbol, { ...c, fc: computeCoinForecasts(c) });
    return m;
  }, [coins]);

  const searchMatches = useMemo(() => {
    const raw = coinSearch.trim().toUpperCase();
    if (!raw) return [];
    const alias = NAME_ALIASES[raw];
    return coins
      .filter(
        (c) =>
          (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
          c.symbol.includes(raw) ||
          (c.base ?? '').toUpperCase().includes(raw),
      )
      .slice(0, 6);
  }, [coins, coinSearch]);

  const picked = pickedSym ? coinMap.get(pickedSym) ?? null : null;

  // Top 3 clean high-liquidity BUY opportunities
  const topBuys = useMemo(() => {
    const pool = [...coinMap.values()].filter(
      (c) =>
        c.fc.actionGroup === 'BUY' &&
        c.fc.h1.pct > 0 &&
        c.fc.d1.pct > 0 &&
        !/B$/.test(c.base || ''),
    );
    const highLiq = pool.filter((c) => (c.quote_volume ?? 0) >= 5_000_000);
    return (highLiq.length ? highLiq : pool)
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct)
      .slice(0, 3);
  }, [coinMap]);

  // Quick personal portfolio snapshot + any urgent EXIT alert
  const pf = useMemo(() => {
    let invested = 0;
    let value = 0;
    const exits: { symbol: string; base: string; pnlPct: number }[] = [];
    for (const p of positions) {
      const c = coinMap.get(p.symbol);
      const liveP = c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const val = qty * liveP;
      const fee = p.amountUsd * 0.002;
      const pnlPct = p.amountUsd > 0 ? ((val - p.amountUsd - fee) / p.amountUsd) * 100 : 0;
      invested += p.amountUsd;
      value += val - fee;
      if (c?.fc.actionGroup === 'SELL') {
        exits.push({ symbol: p.symbol, base: p.base, pnlPct });
      }
    }
    const pnl = value - invested;
    const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
    return { invested, value, pnl, pnlPct, cash: Math.max(0, budget - invested), exits };
  }, [positions, coinMap, budget]);

  // Decide what hero card shows: selected coin OR market-wide advisor
  const heroAction: 'BUY' | 'SELL' | 'WAIT' = picked
    ? picked.fc.actionGroup
    : adv?.action ?? 'WAIT';
  const actCls = heroAction === 'BUY' ? 'sum-buy' : heroAction === 'SELL' ? 'sum-sell' : 'sum-wait';
  const actLabel = heroAction === 'BUY' ? 'اشتري' : heroAction === 'SELL' ? 'بيع' : 'انتظر';
  const heroBase = picked ? picked.base : adv?.base;
  const heroSym = picked ? picked.symbol : adv?.symbol;
  const heroPrice = picked
    ? picked.price
    : adv?.symbol
      ? tickers[adv.symbol]?.price ?? adv.price
      : adv?.price;

  const regime = aiQ.data?.regime?.label_ar;

  return (
    <div className="page sum-page">
      {/* 1. One-line live market status */}
      <div className="sum-status">
        <span className={`live-dot ${conn === 'open' ? 'on' : ''}`} />
        <span className="small muted">
          {regime ? regime : 'السوق متصل لايف'}
          {adv?.fear_greed ? ` • ${adv.fear_greed}` : ''}
        </span>
        {adv?.updated_at ? <span className="small muted num">{timeAgo(adv.updated_at)}</span> : null}
      </div>

      {/* 2. Live Market Open/Closed Status + Countdown Timer */}
      <MarketClockCard />

      {/* 3. Direct Coin Picker (pick any of the 520 coins!) */}
      <div className="sum-picker">
        <div className="chips">
          <button
            type="button"
            className={`chip ${pickedSym === null ? 'active' : ''}`}
            onClick={() => {
              setPickedSym(null);
              setCoinSearch('');
            }}
          >
            🎯 قرار السوق
          </button>
          {QUICK_COINS.map((b) => {
            const sym = `${b}USDT`;
            return (
              <button
                key={sym}
                type="button"
                className={`chip ${pickedSym === sym ? 'active' : ''}`}
                onClick={() => {
                  setPickedSym(sym);
                  setCoinSearch('');
                }}
              >
                <span className="num">{b}</span>
              </button>
            );
          })}
        </div>
        <input
          className="search"
          placeholder="🔍 اختار أي عملة تانية... (SOL / XRP / Chainbase / C)"
          value={coinSearch}
          onChange={(e) => setCoinSearch(e.target.value)}
        />
        {searchMatches.length > 0 && (
          <div className="chips">
            {searchMatches.map((c) => (
              <button
                key={c.symbol}
                type="button"
                className={`chip ${pickedSym === c.symbol ? 'active' : ''}`}
                onClick={() => {
                  setPickedSym(c.symbol);
                  setCoinSearch('');
                }}
              >
                <b className="num">{c.base}</b>{' '}
                <span className="num muted small">{fmtPrice(c.price)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {advQ.error && !adv && !picked && <ErrorBox error={advQ.error} onRetry={advQ.refresh} />}

      {/* 4. THE ONE CLEAR DECISION (for selected coin OR market-wide advisor) */}
      <section className={`card sum-hero ${actCls}`}>
        {!adv && !picked ? (
          <Loading text="بنطلعلك الخلاصة..." />
        ) : (
          <>
            <div className="sum-eyebrow">
              {picked ? `قرار عملة ${picked.base}/USDT • لايف` : 'الخلاصة الآن • قرار واحد على السوق'}
            </div>
            <div className="sum-decision-row">
              <div className="sum-action">{actLabel}</div>
              {heroBase && (
                <div className="sum-coin num">
                  {heroBase}/USDT
                  {isNum(heroPrice) && <span className="sum-price">{fmtPrice(heroPrice)}</span>}
                </div>
              )}
            </div>

            {picked ? (
              <>
                <div className="sum-plan">
                  <div>
                    <span className="small muted">قوة القرار</span>
                    <b className="num">{picked.fc.optimalPct.toFixed(0)}%</b>
                  </div>
                  <div>
                    <span className="small muted">توقع 1س</span>
                    <Pct v={picked.fc.h1.pct} />
                  </div>
                  <div>
                    <span className="small muted">توقع 24س</span>
                    <Pct v={picked.fc.d1.pct} />
                  </div>
                </div>
                <p className="sum-line">
                  {heroAction === 'BUY'
                    ? `الاتجاه إيجابي لـ ${picked.base} — السعر المتوقع خلال 24 ساعة: ${fmtPrice(picked.fc.d1.price)}.`
                    : heroAction === 'SELL'
                      ? `ضغط بيعي على ${picked.base} — لو معاك الأفضل تأمين ربحك أو التحويل لـ USDT، والمتوقع خلال 24س: ${fmtPrice(picked.fc.d1.price)}.`
                      : `الحركة متوازنة على ${picked.base} حالياً — استنى إشارة أوضح قبل الدخول.`}
                </p>
              </>
            ) : (
              <>
                <p className="sum-line">{adv?.instruction}</p>
                {adv?.action === 'BUY' && adv.plan && (
                  <div className="sum-plan">
                    <div>
                      <span className="small muted">دخول</span>
                      <b className="num">{fmtPrice(adv.plan.entry)}</b>
                    </div>
                    <div>
                      <span className="small muted">وقف خسارة</span>
                      <b className="num down">{fmtPrice(adv.plan.stop_loss)}</b>
                    </div>
                    <div>
                      <span className="small muted">هدف 1</span>
                      <b className="num up">{fmtPrice(adv.plan.take_profit_1)}</b>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="sum-hero-actions">
              {heroSym && (
                <Link to={`/coin/${heroSym}`} className="btn primary small">
                  التحليل والجراف ←
                </Link>
              )}
              <Link to="/market" className="btn ghost small">
                كل السوق ({ovQ.data?.stats?.total ?? '520'})
              </Link>
            </div>
          </>
        )}
      </section>

      {/* 5. Urgent portfolio exit alert OR compact snapshot */}
      {positions.length > 0 && (
        <Link to="/portfolio" className={`card sum-pf ${pf.exits.length ? 'sum-pf-alert' : ''}`}>
          <div className="sum-pf-head">
            <div>
              <div className="small muted">محفظتي</div>
              <div className="sum-pf-val num">
                {fmtUsd(pf.value)}{' '}
                <span className={pf.pnl >= 0 ? 'up' : 'down'}>({fmtUsd(pf.pnl, true)})</span>
              </div>
            </div>
            <span className="small muted">التفاصيل ←</span>
          </div>
          {pf.exits.length > 0 && (
            <div className="sum-exit-alert">
              🔴 تنبيه خروج: <b>{pf.exits.map((e) => e.base).join('، ')}</b> — افتح محفظتي للخطة
            </div>
          )}
        </Link>
      )}

      {/* 6. Top 3 clean opportunities */}
      <section className="card sum-list-card">
        <div className="sum-sec-head">
          <h2>أقوى فرص شراء دلوقتي</h2>
          <Link to="/market" className="small muted">
            عرض الكل ←
          </Link>
        </div>

        {topBuys.length === 0 ? (
          <div className="sum-empty">
            مفيش فرص شراء واضحة حالياً — <b>خليك في USDT (كاش)</b> لحد ما السوق يدّي إشارة قوية.
          </div>
        ) : (
          <div className="sum-opps">
            {topBuys.map((c) => (
              <Link key={c.symbol} to={`/coin/${c.symbol}`} className="sum-opp-row">
                <div>
                  <div className="sum-opp-sym num">{c.base}/USDT</div>
                  <div className="small muted num">{fmtPrice(c.price)}</div>
                </div>
                <div className="sum-opp-fc">
                  <span className="small muted">توقع 24س</span>
                  <Pct v={c.fc.d1.pct} />
                </div>
                <span className="sig-badge sig-buy num">{c.fc.optimalPct.toFixed(0)}%</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* 7. Quick links to deeper tools */}
      <div className="sum-links">
        <Link to="/portfolio" className="card sum-tile">
          <span>💼</span>
          <b>محفظتي والتوزيع</b>
        </Link>
        <Link to="/market" className="card sum-tile">
          <span>📊</span>
          <b>جدول السوق والمدارس</b>
        </Link>
        <Link to="/signals" className="card sum-tile">
          <span>🔔</span>
          <b>سجل الأداء</b>
        </Link>
        <Link to="/ai" className="card sum-tile">
          <span>🧠</span>
          <b>مختبر الـ AI</b>
        </Link>
      </div>
    </div>
  );
}
