import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtPrice, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLive, useTickers } from '../live/LiveContext';
import type { AdvisorDecision, CoinDecision, CoinRow } from '../types';
import { ErrorBox, Loading } from './ui';
import { RiskCalculator } from './RiskCalculator';
import { OrSolutionCard } from './OrSolutionCard';

const QUICK_BASES = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'SUI', 'DOGE', 'ALGO', 'C'];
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

const ACTION_META: Record<AdvisorDecision['action'], { cls: string; badge: string; icon: string }> = {
  BUY: { cls: 'adv-buy', badge: 'اشتري الآن', icon: '▲' },
  SELL: { cls: 'adv-sell', badge: 'بيع الآن', icon: '▼' },
  WAIT: { cls: 'adv-wait', badge: 'انتظر', icon: '◆' },
};

const OPINION_CLS: Record<'BUY' | 'SELL' | 'WAIT', string> = {
  BUY: 'sig-buy',
  SELL: 'sig-sell',
  WAIT: 'sig-hold',
};

function coinDecisionToAdvisor(dec: CoinDecision): AdvisorDecision {
  const rawAct =
    dec.or_solution?.optimal_action ??
    dec.final?.action ??
    (dec.action.includes('BUY') ? 'BUY' : dec.action.includes('SELL') ? 'SELL' : 'WAIT');
  const act: 'BUY' | 'SELL' | 'WAIT' = rawAct === 'BUY' ? 'BUY' : rawAct === 'SELL' ? 'SELL' : 'WAIT';
  const tp = dec.trade_plan ?? {};
  const sup = dec.levels?.support?.[0] ?? null;
  const actionAr = dec.or_solution?.optimal_action_ar ?? (act === 'BUY' ? 'اشتري' : act === 'SELL' ? 'بيع' : 'انتظر');

  return {
    updated_at: Math.floor(Date.now() / 1000),
    action: act,
    action_ar: actionAr,
    headline:
      act === 'BUY'
        ? `اشتري ${dec.base}/USDT الآن`
        : act === 'SELL'
          ? `بيع ${dec.base}/USDT الآن`
          : `انتظر على ${dec.base}/USDT الآن`,
    instruction:
      act === 'BUY'
        ? `ادخل حول ${fmtPrice(tp.entry ?? dec.price)} — وقف الخسارة ${fmtPrice(tp.stop_loss)} — الهدف الأول ${fmtPrice(tp.take_profit_1)}.`
        : act === 'SELL'
          ? `لو معاك ${dec.base} اخرج حول ${fmtPrice(dec.price)} — ومتشتريهاش قبل الدعم ${fmtPrice(sup)} وتأكد ارتداد.`
          : dec.or_solution?.why || dec.advice,
    screened_coins: 1,
    model_version: dec.model_version ?? null,
    fear_greed: dec.fear_greed?.label_ar ?? null,
    reasons: [],
    symbol: dec.symbol,
    base: dec.base,
    price: dec.price,
    plan:
      act === 'BUY'
        ? {
            entry: tp.entry ?? dec.price,
            stop_loss: tp.stop_loss ?? null,
            take_profit_1: tp.take_profit_1 ?? null,
            take_profit_2: tp.take_profit_2 ?? null,
          }
        : act === 'SELL'
          ? { exit: dec.price, next_support: sup }
          : null,
    advisors: dec.schools.map((s) => ({
      id: s.id,
      name: s.name,
      role: s.role,
      verdict: s.verdict,
      opinion: s.opinion,
      reason: s.summary,
    })),
    or_solution: dec.or_solution ?? null,
  };
}

export function ExclusiveAdvisorCard({ coins = [] }: { coins?: CoinRow[] }) {
  const { advisor: liveAdvisor, conn } = useLive();
  const tickers = useTickers();
  const [selectedSym, setSelectedSym] = useState<string | null>(null); // null = market-wide best
  const [query, setQuery] = useState('');

  const advQ = usePolling<AdvisorDecision>(() => api.advisor(), 30_000, []);
  const coinDecQ = usePolling<CoinDecision | null>(
    () => (selectedSym ? api.decision(selectedSym) : Promise.resolve(null)),
    45_000,
    [selectedSym],
  );

  const searchMatches = useMemo(() => {
    const raw = query.trim().toUpperCase();
    if (!raw) return [];
    const alias = NAME_ALIASES[raw];
    return coins
      .filter(
        (c) =>
          (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
          c.symbol.includes(raw) ||
          (c.base ?? '').toUpperCase().includes(raw),
      )
      .slice(0, 8);
  }, [coins, query]);

  const marketAdvisor =
    liveAdvisor && (!advQ.data || liveAdvisor.updated_at >= advQ.data.updated_at)
      ? liveAdvisor
      : advQ.data;

  const d: AdvisorDecision | null | undefined = selectedSym
    ? coinDecQ.data && coinDecQ.data.symbol === selectedSym
      ? coinDecisionToAdvisor(coinDecQ.data)
      : null
    : marketAdvisor;

  const isLoadingCoin = Boolean(selectedSym) && coinDecQ.loading && !d;
  const switcher = (
    <div className="adv-switcher" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
      <div className="chips">
        <button
          type="button"
          className={`chip ${selectedSym === null ? 'active' : ''}`}
          onClick={() => {
            setSelectedSym(null);
            setQuery('');
          }}
        >
          🎯 قرار السوق
        </button>
        {QUICK_BASES.map((b) => {
          const sym = `${b}USDT`;
          return (
            <button
              key={sym}
              type="button"
              className={`chip ${selectedSym === sym ? 'active' : ''}`}
              onClick={() => {
                setSelectedSym(sym);
                setQuery('');
              }}
            >
              <span className="num">{b}</span>
            </button>
          );
        })}
      </div>
      <input
        className="search"
        placeholder="🔍 غيّر العملة هنا... (SOL / XRP / Chainbase / C)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {searchMatches.length > 0 && (
        <div className="chips">
          {searchMatches.map((c) => (
            <button
              key={c.symbol}
              type="button"
              className={`chip ${selectedSym === c.symbol ? 'active' : ''}`}
              onClick={() => {
                setSelectedSym(c.symbol);
                setQuery('');
              }}
            >
              <b className="num">{c.base}</b>{' '}
              <span className="num muted small">{fmtPrice(c.price)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  if (!selectedSym && advQ.error && !d) return <ErrorBox error={advQ.error} onRetry={advQ.refresh} />;
  if (selectedSym && coinDecQ.error && !d) {
    return (
      <section className="card adv-card">
        {switcher}
        <ErrorBox error={coinDecQ.error} onRetry={coinDecQ.refresh} />
      </section>
    );
  }
  if (!d || isLoadingCoin) {
    return (
      <section className="card adv-card">
        {switcher}
        <Loading
          text={
            selectedSym
              ? `بنحلّل ${selectedSym.replace('USDT', '')}/USDT بالـ 5 مدارس + OR + الأخبار + الحيتان...`
              : 'المستشار الحصري بيفحص كل العملات الآن لاستخراج قرار واحد نهائي...'
          }
        />
      </section>
    );
  }

  const meta = ACTION_META[d.action];
  const livePrice = d.symbol ? tickers[d.symbol]?.price ?? d.price : d.price;

  return (
    <section className={`card adv-card ${meta.cls}`}>
      {switcher}

      <div className="adv-head">
        <div>
          <div className="adv-eyebrow">
            <span className={`live-dot ${conn === 'open' ? 'on' : ''}`} />
            <span>
              {selectedSym
                ? `تحليل المستشار الحصري لـ ${d.base}/USDT`
                : 'المستشار الحصري — قرار واحد فقط لايف'}
            </span>
            <span className="muted small">• {timeAgo(d.updated_at)}</span>
          </div>
          <h2 className="adv-headline">{d.headline}</h2>
        </div>

        <div className="adv-action-pill">
          <span className="adv-icon">{meta.icon}</span>
          <span>{meta.badge}</span>
        </div>
      </div>

      <p className="adv-instruction">{d.instruction}</p>

      {d.symbol && (
        <div className="adv-plan-row">
          <div className="adv-plan-item">
            <span className="muted small">العملة المختارة</span>
            <b className="num adv-sym">{d.base}/USDT</b>
          </div>
          <div className="adv-plan-item">
            <span className="muted small">السعر الحي</span>
            <b className="num">{fmtPrice(livePrice)}</b>
          </div>
          {d.action === 'BUY' && d.plan && (
            <>
              <div className="adv-plan-item">
                <span className="muted small">سعر الدخول</span>
                <b className="num">{fmtPrice(d.plan.entry ?? livePrice)}</b>
              </div>
              <div className="adv-plan-item">
                <span className="muted small">وقف الخسارة</span>
                <b className="num down">{fmtPrice(d.plan.stop_loss)}</b>
              </div>
              <div className="adv-plan-item">
                <span className="muted small">الهدف الأول</span>
                <b className="num up">{fmtPrice(d.plan.take_profit_1)}</b>
              </div>
              <div className="adv-plan-item">
                <span className="muted small">الهدف الثاني</span>
                <b className="num up">{fmtPrice(d.plan.take_profit_2)}</b>
              </div>
            </>
          )}
          {d.action === 'SELL' && d.plan && (
            <>
              <div className="adv-plan-item">
                <span className="muted small">منطقة الخروج</span>
                <b className="num down">{fmtPrice(d.plan.exit ?? livePrice)}</b>
              </div>
              <div className="adv-plan-item">
                <span className="muted small">أقرب دعم</span>
                <b className="num">{fmtPrice(d.plan.next_support)}</b>
              </div>
            </>
          )}
          <div className="adv-plan-cta">
            <Link to={`/coin/${d.symbol}`} className="btn primary small">
              افتح الجراف الحي ←
            </Link>
          </div>
        </div>
      )}

      {d.action === 'BUY' && d.plan && (
        <RiskCalculator
          entry={d.plan.entry ?? livePrice}
          stopLoss={d.plan.stop_loss}
          tp1={d.plan.take_profit_1}
          tp2={d.plan.take_profit_2}
          symbol={d.base}
        />
      )}

      {d.or_solution && <OrSolutionCard or={d.or_solution} defaultOpen={false} />}

      {d.reasons.length > 0 && (
        <ul className="adv-reasons">
          {d.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}

      {d.advisors.length > 0 && (
        <div className="adv-advisors">
          <div className="small muted adv-advisors-title">رأي المستشارين الخمسة (قرار حاسم بدون احتمالات):</div>
          <div className="adv-advisors-grid">
            {d.advisors.map((a) => (
              <div key={a.id} className="adv-advisor-item">
                <div className="adv-advisor-top">
                  <span className="adv-advisor-name">{a.name}</span>
                  <span className={`sig-badge ${OPINION_CLS[a.verdict]}`}>
                    {a.opinion ||
                      (a.verdict === 'BUY'
                        ? 'رأيي: شراء'
                        : a.verdict === 'SELL'
                          ? 'رأيي: بيع'
                          : 'رأيي: انتظار')}
                  </span>
                </div>
                {a.reason && <div className="muted small adv-advisor-reason">{a.reason}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="adv-foot small muted">
        <span>
          {selectedSym ? (
            <>تحليل مباشر لـ <b className="num">{d.base}/USDT</b></>
          ) : (
            <>تم فحص <b className="num">{d.screened_coins}</b> عملة على Binance</>
          )}
          {d.fear_greed ? ` • مزاج السوق: ${d.fear_greed}` : ''}
          {d.model_version ? ` • AI v${d.model_version}` : ''}
        </span>
        <button
          className="btn ghost small"
          onClick={selectedSym ? coinDecQ.refresh : advQ.refresh}
          type="button"
        >
          تحديث القرار الآن
        </button>
      </div>
    </section>
  );
}
