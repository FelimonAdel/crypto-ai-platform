import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fetchSnapshotExtra } from '../edge/snapshotExtra';
import { ErrorBox, Loading, Pct } from '../components/ui';
import { fmtVolume, isNum } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useTickers } from '../live/LiveContext';

function tileColor(chg: number): string {
  if (chg >= 8) return '#059669';
  if (chg >= 3) return '#0ecb81';
  if (chg > 0.3) return 'rgba(14, 203, 129, 0.48)';
  if (chg <= -8) return '#b91c1c';
  if (chg <= -3) return '#f6465d';
  if (chg < -0.3) return 'rgba(246, 70, 93, 0.48)';
  return '#2b3139';
}

export function Heatmap() {
  const ovQ = usePolling(api.overview, 30_000);
  const macroQ = usePolling(fetchSnapshotExtra, 120_000);
  const tickers = useTickers();

  const top = useMemo(() => {
    const base = ovQ.data?.coins ?? [];
    return base
      .map((c) => {
        const t = tickers[c.symbol];
        return t
          ? {
              ...c,
              price: isNum(t.price) ? t.price : c.price,
              change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
              quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
            }
          : c;
      })
      .sort((a, b) => (b.quote_volume ?? 0) - (a.quote_volume ?? 0))
      .slice(0, 60);
  }, [ovQ.data, tickers]);

  const macro = macroQ.data?.macro;

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>🌡️ خريطة السوق والماكرو العالمي</h1>
          <p className="muted small">
            أكبر 60 عملة على Binance Spot حسب السيولة اليومية + هيمنة Bitcoin/Ethereum والقيمة السوقية الحية من CoinGecko.
          </p>
        </div>
      </div>

      {/* Live Macro Banner */}
      {macro && (
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-label">هيمنة Bitcoin (BTC.D)</div>
            <div className="stat-val num">{macro.btc_dom !== null ? `${macro.btc_dom}%` : '—'}</div>
            <div className="small muted">{macro.alt_season_note ?? ''}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">هيمنة Ethereum (ETH.D)</div>
            <div className="stat-val num">{macro.eth_dom !== null ? `${macro.eth_dom}%` : '—'}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">إجمالي القيمة السوقية</div>
            <div className="stat-val num">
              {macro.total_mcap_usd ? `$${(macro.total_mcap_usd / 1e12).toFixed(2)}T` : '—'}
            </div>
            {macro.mcap_change_24h_pct !== null && (
              <div className="small num">
                24س: <Pct v={macro.mcap_change_24h_pct} />
              </div>
            )}
          </div>
          {macro.fx_rates?.EGP && (
            <div className="stat-card">
              <div className="stat-label">سعر التحويل (USD/EGP)</div>
              <div className="stat-val num">{macro.fx_rates.EGP.toFixed(2)} ج.م</div>
              {macro.fx_rates.EUR && <div className="small muted num">EUR: {macro.fx_rates.EUR.toFixed(3)}</div>}
            </div>
          )}
        </div>
      )}

      {ovQ.error && !ovQ.data && <ErrorBox error={ovQ.error} onRetry={ovQ.refresh} />}
      {ovQ.loading && !ovQ.data && <Loading text="جاري تحميل خريطة السوق..." />}

      <div className="felo-heatmap-grid">
        {top.map((c) => {
          const chg = c.change_24h ?? 0;
          return (
            <Link
              key={c.symbol}
              to={`/coin/${c.symbol}`}
              className="felo-hm-tile"
              style={{ background: tileColor(chg) }}
            >
              <b className="num">{c.base}</b>
              <span className="num small">{chg >= 0 ? '+' : ''}{chg.toFixed(2)}%</span>
              <span className="felo-hm-vol num">{fmtVolume(c.quote_volume)}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
