import { useEffect, useState } from 'react';
import { fetchSnapshotExtra } from '../edge/snapshotExtra';
import { Loading } from '../components/ui';
import { fmtTime } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLive } from '../live/LiveContext';

interface HealthCheck {
  name: string;
  ok: boolean | null;
  detail: string;
}

export function BacktestLab() {
  const { conn } = useLive();
  const q = usePolling(fetchSnapshotExtra, 60_000);
  const [checks, setChecks] = useState<HealthCheck[]>([
    { name: 'Binance Spot REST API', ok: null, detail: 'جاري الفحص...' },
    { name: 'CoinGecko Global Macro', ok: null, detail: 'جاري الفحص...' },
    { name: 'Fear & Greed Index', ok: null, detail: 'جاري الفحص...' },
  ]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const probe = async (name: string, url: string): Promise<HealthCheck> => {
        const t0 = performance.now();
        try {
          const r = await fetch(url);
          const ms = Math.round(performance.now() - t0);
          return { name, ok: r.ok, detail: r.ok ? `متصل • ${ms}ms` : `HTTP ${r.status}` };
        } catch {
          return { name, ok: false, detail: 'تعذّر الاتصال من المتصفح' };
        }
      };
      const res = await Promise.all([
        probe('Binance Spot REST API', 'https://data-api.binance.vision/api/v3/ping'),
        probe('CoinGecko Global Macro', 'https://api.coingecko.com/api/v3/ping'),
        probe('Fear & Greed Index', 'https://api.alternative.me/fng/?limit=1'),
      ]);
      if (alive) setChecks(res);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const bt = q.data?.backtest_report;
  const ov = bt?.overall;

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>🔬 مختبر الاختبارات وصحة النظام</h1>
          <p className="muted small">
            نتائج Walk-Forward السببية بدون Look-Ahead Bias شاملة عمولة 0.2% وانزلاق 0.1% + فحص اتصال المصادر الحية.
          </p>
        </div>
      </div>

      {/* Live System Health */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>🩺 صحة النظام والمصادر الحية (System Health)</h3>
        <div className="felo-vetted-list">
          <div className="felo-held-row">
            <b>Binance WebSocket Live</b>
            <span className={`sig-badge ${conn === 'open' ? 'sig-buy' : 'sig-hold'}`}>
              {conn === 'open' ? 'متصل لايف' : conn === 'connecting' ? 'بيتصل...' : 'غير متصل'}
            </span>
          </div>
          {checks.map((c) => (
            <div key={c.name} className="felo-held-row">
              <div>
                <b>{c.name}</b>
                <div className="small muted num">{c.detail}</div>
              </div>
              <span className={`sig-badge ${c.ok === true ? 'sig-buy' : c.ok === false ? 'sig-sell' : 'sig-hold'}`}>
                {c.ok === true ? 'شغال ✓' : c.ok === false ? 'مشكلة ✕' : 'فحص...'}
              </span>
            </div>
          ))}
          <div className="felo-held-row">
            <div>
              <b>آخر لقطة سحابية (AI Snapshot)</b>
              <div className="small muted num">
                {q.data?.generated_at ? fmtTime(q.data.generated_at) : 'جاري التحميل...'}
              </div>
            </div>
            <span className={`sig-badge ${q.data?.telegram?.configured ? 'sig-buy' : 'sig-hold'}`}>
              تيليجرام: {q.data?.telegram?.configured ? 'متصل ✓' : 'غير مضبوط'}
            </span>
          </div>
        </div>
      </section>

      {/* Walk-Forward Backtest Report */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>📊 تقرير الاختبار المستقل (Backtesting Lab)</h3>
        {q.loading && !q.data && <Loading text="جاري تحميل نتائج الاختبار..." />}
        {bt && ov ? (
          <>
            <div className="felo-held-row" style={{ marginBottom: 12 }}>
              <div>
                <b>{bt.strategy}</b>
                <div className="small muted">
                  التكلفة المخصومة: {bt.cost_model_pct}% ذهاب وعودة • أفق التقييم: {bt.horizon_hours} ساعة
                </div>
              </div>
              <span className={`sig-badge ${bt.approved_for_live ? 'sig-buy' : 'sig-sell'}`}>
                {bt.approved_for_live ? 'مؤهلة ✓' : 'قيد الاختبار — لا تُستخدم حقيقياً'}
              </span>
            </div>

            <div className="felo-plan-grid num" style={{ marginBottom: 12 }}>
              <div>
                <span className="small muted">عدد الصفقات</span>
                <b>{ov.trades}</b>
              </div>
              <div>
                <span className="small muted">Win Rate (CI 95%)</span>
                <b>{ov.win_rate_pct}% ({ov.ci95_low_pct}–{ov.ci95_high_pct}%)</b>
              </div>
              <div>
                <span className="small muted">Profit Factor</span>
                <b className={ov.profit_factor >= 1.25 ? 'up' : 'down'}>{ov.profit_factor}</b>
              </div>
              <div>
                <span className="small muted">Expected Value</span>
                <b className={ov.expected_value_pct > 0 ? 'up' : 'down'}>
                  {ov.expected_value_pct >= 0 ? '+' : ''}{ov.expected_value_pct}%
                </b>
              </div>
              <div>
                <span className="small muted">Sharpe Ratio</span>
                <b>{ov.sharpe}</b>
              </div>
              <div>
                <span className="small muted">Sortino Ratio</span>
                <b>{ov.sortino}</b>
              </div>
              <div>
                <span className="small muted">Calmar Ratio</span>
                <b>{ov.calmar}</b>
              </div>
              <div>
                <span className="small muted">Max Drawdown</span>
                <b className="down">-{ov.max_drawdown_pct}%</b>
              </div>
            </div>

            <div className="table-wrap">
              <table className="coins-table">
                <thead>
                  <tr>
                    <th>حالة السوق</th>
                    <th>الصفقات</th>
                    <th>Win Rate</th>
                    <th>Profit Factor</th>
                    <th>Avg Win / Loss</th>
                    <th>صافي العائد</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(bt.by_regime).map(([reg, r]) => (
                    <tr key={reg}>
                      <td><b>{reg === 'UP' ? 'صاعد' : reg === 'DOWN' ? 'هابط' : 'عرضي'}</b></td>
                      <td className="num">{r.trades}</td>
                      <td className="num">{r.win_rate_pct}%</td>
                      <td className="num">{r.profit_factor}</td>
                      <td className="num small">
                        <span className="up">+{r.avg_win_pct}%</span> / <span className="down">{r.avg_loss_pct}%</span>
                      </td>
                      <td className={`num ${r.net_return_pct >= 0 ? 'up' : 'down'}`}>
                        {r.net_return_pct >= 0 ? '+' : ''}{r.net_return_pct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="small muted" style={{ lineHeight: 1.65 }}>
            أول تقرير Walk-Forward هيتولّد تلقائياً مع دورة GitHub Actions الجاية (خلال 30 دقيقة) ويتعرض هنا بالأرقام الحقيقية الكاملة.
          </div>
        )}
      </section>
    </div>
  );
}
