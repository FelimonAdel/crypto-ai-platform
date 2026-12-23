import { useMemo, useState } from 'react';
import { computePositionSize, runMonteCarlo, stressTestPortfolio } from '../edge/risk';
import { usePortfolio } from '../hooks/usePortfolio';
import { useRiskSettings } from '../hooks/useRiskSettings';

function fmtUsd(v: number) {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function RiskCenter() {
  const { config, update, reset } = useRiskSettings();
  const { budget, positions } = usePortfolio();

  const [entry, setEntry] = useState('100');
  const [stop, setStop] = useState('96');
  const [winRate, setWinRate] = useState('52');
  const [rr, setRr] = useState('2.0');
  const [tradesN, setTradesN] = useState('50');

  const cryptoExposure = useMemo(
    () => positions.reduce((s, p) => s + p.amountUsd, 0),
    [positions],
  );
  const equity = Math.max(budget, cryptoExposure);

  const posSize = useMemo(
    () => computePositionSize(equity, Number(entry), Number(stop), config),
    [equity, entry, stop, config],
  );

  const stress = useMemo(
    () => stressTestPortfolio(equity, cryptoExposure > 0 ? cryptoExposure : equity * 0.5),
    [equity, cryptoExposure],
  );

  const mc = useMemo(
    () =>
      runMonteCarlo(
        Math.max(100, equity),
        Number(winRate) || 50,
        Number(rr) || 1.5,
        config.maxRiskPerTradePct,
        Math.min(200, Math.max(10, Number(tradesN) || 50)),
        1000,
      ),
    [equity, winRate, rr, config.maxRiskPerTradePct, tradesN],
  );

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>🛡️ مركز إدارة المخاطر المستقل</h1>
          <p className="muted small">
            Spot فقط بدون رافعة مالية وبدون Martingale — يتحكم في حجم الصفقات ويحمي رأس المال بحدود قابلة للتعديل.
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={reset}>
          إعادة الإعدادات المحافظة
        </button>
      </div>

      {/* Editable Conservative Risk Limits */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>1) حدود المخاطر النشطة (قابلة للتعديل)</h3>
        <div className="felo-risk-grid">
          <label className="felo-field">
            <span className="small muted">أقصى مخاطرة لكل صفقة (%)</span>
            <input
              type="number"
              step="0.25"
              min="0.25"
              max="5"
              className="search num"
              value={config.maxRiskPerTradePct}
              onChange={(e) => update('maxRiskPerTradePct', Number(e.target.value) || 1)}
            />
          </label>
          <label className="felo-field">
            <span className="small muted">حد الخسارة اليومي (%)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="15"
              className="search num"
              value={config.dailyLossLimitPct}
              onChange={(e) => update('dailyLossLimitPct', Number(e.target.value) || 3)}
            />
          </label>
          <label className="felo-field">
            <span className="small muted">حد الخسارة الأسبوعي (%)</span>
            <input
              type="number"
              step="0.5"
              min="2"
              max="25"
              className="search num"
              value={config.weeklyLossLimitPct}
              onChange={(e) => update('weeklyLossLimitPct', Number(e.target.value) || 6)}
            />
          </label>
          <label className="felo-field">
            <span className="small muted">أقصى تراجع للمحفظة Drawdown (%)</span>
            <input
              type="number"
              step="1"
              min="3"
              max="40"
              className="search num"
              value={config.maxDrawdownLimitPct}
              onChange={(e) => update('maxDrawdownLimitPct', Number(e.target.value) || 10)}
            />
          </label>
          <label className="felo-field">
            <span className="small muted">أقصى تعرض لعملة واحدة (%)</span>
            <input
              type="number"
              step="5"
              min="5"
              max="100"
              className="search num"
              value={config.maxExposurePerAssetPct}
              onChange={(e) => update('maxExposurePerAssetPct', Number(e.target.value) || 25)}
            />
          </label>
          <label className="felo-field">
            <span className="small muted">أقل سيولة مسموحة ($M)</span>
            <input
              type="number"
              step="1"
              min="1"
              max="100"
              className="search num"
              value={Math.round(config.minLiquidityUsd / 1_000_000)}
              onChange={(e) => update('minLiquidityUsd', (Number(e.target.value) || 5) * 1_000_000)}
            />
          </label>
        </div>
      </section>

      {/* Spot Position Sizing Calculator */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>2) حاسبة حجم الصفقة الآمن (تشمل عمولة + انزلاق 0.3%)</h3>
        <div className="felo-risk-grid" style={{ marginBottom: 12 }}>
          <label className="felo-field">
            <span className="small muted">رأس المال الحالي (من محفظتك)</span>
            <input className="search num" value={fmtUsd(equity)} readOnly />
          </label>
          <label className="felo-field">
            <span className="small muted">سعر الدخول</span>
            <input type="number" step="any" className="search num" value={entry} onChange={(e) => setEntry(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">وقف الخسارة (Stop Loss)</span>
            <input type="number" step="any" className="search num" value={stop} onChange={(e) => setStop(e.target.value)} />
          </label>
        </div>

        {posSize.valid ? (
          <div className="felo-plan-grid num">
            <div>
              <span className="small muted">المبلغ الموصى به</span>
              <b className="up">{fmtUsd(posSize.notionalUsd ?? 0)}</b>
            </div>
            <div>
              <span className="small muted">نسبة من المحفظة</span>
              <b>{posSize.exposurePct}%</b>
            </div>
            <div>
              <span className="small muted">الكمية (وحدات)</span>
              <b>{posSize.qty}</b>
            </div>
            <div>
              <span className="small muted">أقصى خسارة متوقعة</span>
              <b className="down">-{fmtUsd(posSize.maxLossUsd ?? 0)}</b>
            </div>
          </div>
        ) : (
          <div className="small down">{posSize.reason}</div>
        )}
        <div className="small muted" style={{ marginTop: 8 }}>
          تنبيه: وقف الخسارة لا يضمن الخروج بالسعر المحدد تماماً أثناء الانهيارات العنيفة (Slippage).
        </div>
      </section>

      {/* Stress Testing */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>
          3) اختبار الصدمات (Stress Test — على تعرض {fmtUsd(cryptoExposure > 0 ? cryptoExposure : equity * 0.5)})
        </h3>
        <div className="table-wrap">
          <table className="coins-table">
            <thead>
              <tr>
                <th>السيناريو</th>
                <th>الخسارة المقدرة</th>
                <th>تراجع المحفظة</th>
                <th>الرصيد المتبقي</th>
              </tr>
            </thead>
            <tbody>
              {stress.map((s) => (
                <tr key={s.label}>
                  <td>{s.label}</td>
                  <td className="num down">-{fmtUsd(s.lossUsd)}</td>
                  <td className="num down">-{s.drawdownPct}%</td>
                  <td className="num">{fmtUsd(s.newEquityUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Real 1,000-run Monte Carlo Simulation */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>4) محاكاة مونت كارلو (1,000 مسار عشوائي حقيقي)</h3>
        <div className="felo-risk-grid" style={{ marginBottom: 12 }}>
          <label className="felo-field">
            <span className="small muted">نسبة النجاح المتوقعة (%)</span>
            <input type="number" min="10" max="90" className="search num" value={winRate} onChange={(e) => setWinRate(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">نسبة العائد/المخاطرة (R/R)</span>
            <input type="number" step="0.1" min="0.5" max="6" className="search num" value={rr} onChange={(e) => setRr(e.target.value)} />
          </label>
          <label className="felo-field">
            <span className="small muted">عدد الصفقات</span>
            <input type="number" min="10" max="200" className="search num" value={tradesN} onChange={(e) => setTradesN(e.target.value)} />
          </label>
        </div>

        <div className="felo-plan-grid num">
          <div>
            <span className="small muted">الرصيد الوسيط</span>
            <b className={mc.medianEquity >= equity ? 'up' : 'down'}>{fmtUsd(mc.medianEquity)}</b>
          </div>
          <div>
            <span className="small muted">أسوأ 10% / أفضل 10%</span>
            <b>{fmtUsd(mc.p10Equity)} / {fmtUsd(mc.p90Equity)}</b>
          </div>
          <div>
            <span className="small muted">أقصى تراجع متوقع (P95)</span>
            <b className="down">-{mc.p95MaxDdPct}%</b>
          </div>
          <div>
            <span className="small muted">احتمال الربح / خسارة 20%</span>
            <b>{mc.probProfitPct}% / <span className="down">{mc.probDrawdown20Pct}%</span></b>
          </div>
        </div>
      </section>
    </div>
  );
}
