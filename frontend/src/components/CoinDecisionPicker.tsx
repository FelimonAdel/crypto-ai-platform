import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtNum, fmtPct, fmtPrice, isNum } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useTicker } from '../live/LiveContext';
import type { CoinRow } from '../types';
import { ExpertPanel } from './ExpertPanel';
import { OrSolutionCard } from './OrSolutionCard';
import { ErrorBox, Loading, Pct, SignalBadge } from './ui';

const QUICK_BASES = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'SUI', 'ADA', 'AVAX', 'LINK', 'PEPE', 'WLD'];

export function CoinDecisionPicker({ coins }: { coins: CoinRow[] }) {
  const [selected, setSelected] = useState<string>('BTCUSDT');
  const [search, setSearch] = useState<string>('');
  const [openMenu, setOpenMenu] = useState<boolean>(false);

  const pulseQ = usePolling(api.marketPulse, 60_000);
  const decQ = usePolling(() => api.decision(selected), 45_000, [selected]);
  const liveTicker = useTicker(selected);

  const matches = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (!q) return coins.slice(0, 30);
    return coins
      .filter((c) => c.symbol.includes(q) || (c.base ?? '').toUpperCase().includes(q))
      .slice(0, 35);
  }, [coins, search]);

  const pickCoin = (sym: string) => {
    setSelected(sym);
    setSearch('');
    setOpenMenu(false);
  };

  const d = decQ.data;
  const livePrice = liveTicker?.price ?? d?.price ?? null;
  const liveChg = liveTicker?.change_24h ?? d?.change_24h ?? null;
  const tp = d?.trade_plan ?? {};
  const fng = pulseQ.data?.fear_greed ?? d?.fear_greed;
  const breadth = pulseQ.data?.breadth;

  return (
    <section className="card decision-hub" aria-label="مستشار القرار الفوري وتحليلات المتخصصين">
      {/* Live Market Pulse & Fear/Greed Header Strip */}
      {fng && (
        <div className="pulse-banner">
          <div className="pulse-item">
            <span className="muted small">مؤشر الخوف والطمع العالمي</span>
            <div className="pulse-fng">
              <span className={`fng-pill ${fng.value <= 30 ? 'fear' : fng.value >= 70 ? 'greed' : 'mid'} num`}>
                {fng.value}/100
              </span>
              <b>{fng.label_ar}</b>
            </div>
          </div>
          {breadth && (
            <div className="pulse-item">
              <span className="muted small">اتساع السوق (520+ عملة)</span>
              <div>
                <b className="num">{breadth.up_trend_pct}%</b> في مسار صاعد • متوسط RSI:{' '}
                <b className="num">{fmtNum(breadth.avg_rsi, 1)}</b>
              </div>
            </div>
          )}
          <div className="pulse-note muted small">{fng.specialist_note}</div>
        </div>
      )}

      {/* Coin Picker Controls */}
      <div className="picker-bar">
        <div>
          <div className="opt-kicker">🧠 مستشار القرار الفوري + إجماع 5 مدارس متخصصين</div>
          <h2>اختار أي عملة وشوف أحسن قرار شراء أو بيع دلوقتي</h2>
        </div>

        <div className="picker-controls">
          <div className="picker-dropdown-wrap">
            <input
              id="decision-coin-search"
              className="search picker-input"
              placeholder={`🔎 اختار من ${coins.length || 520} عملة... (اكتب مثلاً SOL أو PEPE)`}
              value={search}
              onFocus={() => setOpenMenu(true)}
              onBlur={() => window.setTimeout(() => setOpenMenu(false), 180)}
              onChange={(e) => {
                setSearch(e.target.value);
                setOpenMenu(true);
              }}
            />
            {openMenu && matches.length > 0 && (
              <div className="picker-menu">
                {matches.map((c) => (
                  <button
                    key={c.symbol}
                    type="button"
                    className={`picker-option ${c.symbol === selected ? 'active' : ''}`}
                    onMouseDown={() => pickCoin(c.symbol)}
                  >
                    <span className="num">
                      <b>{c.base}</b>/USDT
                    </span>
                    <span className="num muted small">{fmtPrice(c.price)}</span>
                    <SignalBadge signal={c.signal} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="chips">
        {QUICK_BASES.map((b) => {
          const sym = `${b}USDT`;
          return (
            <button
              key={sym}
              type="button"
              id={`quick-pick-${b}`}
              className={`chip ${selected === sym ? 'active' : ''}`}
              onClick={() => pickCoin(sym)}
            >
              <span className="num">{b}</span>
            </button>
          );
        })}
      </div>

      {decQ.error && !d && <ErrorBox error={decQ.error} onRetry={decQ.refresh} />}
      {decQ.loading && !d ? (
        <Loading text={`بنجمع تحليلات الـ 5 متخصصين وبيانات الحيتان والـ AI لعملة ${selected}...`} />
      ) : (
        d && (
          <div className="decision-result">
            <div className="verdict-banner">
              <div className="verdict-main">
                <div className="verdict-top">
                  <span className="opt-symbol num">{d.base}/USDT</span>
                  <span className="opt-live-price num">{fmtPrice(livePrice)}</span>
                  <Pct v={liveChg} />
                  <SignalBadge signal={d.action} large />
                </div>
                <div className="verdict-headline">{d.headline}</div>
                <div className="verdict-advice">{d.advice}</div>
              </div>

              <div className="verdict-votes">
                <div className="small muted">القرار الحصري</div>
                <div className="final-choice-badge">
                  <span
                    className={`sig-badge ${
                      d.final?.action === 'BUY'
                        ? 'sig-buy'
                        : d.final?.action === 'SELL'
                          ? 'sig-sell'
                          : 'sig-hold'
                    }`}
                  >
                    {d.final?.action_ar ||
                      (d.action.includes('BUY') ? 'اشتري' : d.action.includes('SELL') ? 'بيع' : 'انتظر')}
                  </span>
                </div>
                <Link to={`/coin/${d.symbol}`} className="btn primary small">
                  متابعة الجراف الحي لـ {d.base} ←
                </Link>
              </div>
            </div>

            <div className="opt-plan-grid">
              <div className="opt-plan-item">
                <span className="muted small">سعر الدخول المرجعي</span>
                <b className="num">{fmtPrice(tp.entry ?? livePrice)}</b>
              </div>
              <div className="opt-plan-item">
                <span className="muted small">وقف الخسارة لحماية رأس المال</span>
                <b className="num down">
                  {fmtPrice(tp.stop_loss)}{' '}
                  {isNum(tp.entry) && isNum(tp.stop_loss) && tp.entry !== 0 && (
                    <span className="small">({fmtPct(((tp.stop_loss - tp.entry) / tp.entry) * 100)})</span>
                  )}
                </b>
              </div>
              <div className="opt-plan-item">
                <span className="muted small">الهدف الأول (TP1)</span>
                <b className="num up">{fmtPrice(tp.take_profit_1)}</b>
              </div>
              <div className="opt-plan-item">
                <span className="muted small">الهدف الثاني (TP2)</span>
                <b className="num up">{fmtPrice(tp.take_profit_2)}</b>
              </div>
              <div className="opt-plan-item">
                <span className="muted small">توقع الـ AI (6س / 24س)</span>
                <b className="num">
                  <Pct v={d.expected_returns?.['6'] ?? null} /> / <Pct v={d.expected_returns?.['24'] ?? null} />
                </b>
              </div>
            </div>

            {d.or_solution && <OrSolutionCard or={d.or_solution} defaultOpen={false} />}

            <ExpertPanel decision={d} />
          </div>
        )
      )}
    </section>
  );
}
