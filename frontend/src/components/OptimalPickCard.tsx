import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtNum, fmtPct, fmtPrice, fmtVolume, isNum, trendLabel } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useTicker } from '../live/LiveContext';
import { INTERVALS, type Interval, type OptimalCandidate } from '../types';
import { Loading, Pct, SignalBadge } from './ui';

const TF_LABEL: Record<Interval, string> = {
  '15m': '15 دقيقة',
  '1h': 'ساعة',
  '4h': '4 ساعات',
  '1d': 'يومي',
};

function CandidateBody({
  cand,
  qualified,
  mode,
}: {
  cand: OptimalCandidate;
  qualified: boolean;
  mode: 'buy' | 'sell';
}) {
  const liveTicker = useTicker(cand.symbol);
  const livePrice = liveTicker?.price ?? cand.price;
  const liveChg = liveTicker?.change_24h ?? cand.change_24h;
  const tp = cand.trade_plan ?? {};
  const er = cand.expected_returns ?? {};
  const bt = cand.backtest ?? {};

  return (
    <div className="opt-body">
      {!qualified && mode === 'buy' && (
        <div className="opt-warning">
          🛡️ <b>تنبيه فلتر الأمان الصارم:</b> مفيش عملة في السوق حالياً مكمّلة 4 بوابات شراء مؤكدة بسبب ضعف السوق العام —
          العملة المعروضة تحت هي <b>الأقرب للمراقبة فقط</b> والانتظار حالياً أسلم لرأس مالك.
        </div>
      )}

      <div className="opt-main-grid">
        {/* Left column: Coin hero + Trade plan + Timeframe matrix */}
        <div className="opt-col">
          <div className="opt-coin-hero">
            <div className="opt-coin-id">
              <span className="coin-avatar big">{cand.base.slice(0, 1)}</span>
              <div>
                <div className="opt-symbol-line">
                  <span className="opt-symbol num">{cand.base}/USDT</span>
                  <SignalBadge signal={cand.signal} large />
                  {isNum(cand.model_version) && <span className="model-ver">AI v{cand.model_version}</span>}
                </div>
                <div className="muted small">
                  سيولة 24س: <span className="num">{fmtVolume(cand.quote_volume)}</span> • احتمال{' '}
                  {mode === 'buy' ? 'الصعود' : 'الهبوط'} بالـ AI:{' '}
                  <b className="num">
                    {isNum(cand.prob_up)
                      ? `${((mode === 'buy' ? cand.prob_up : 1 - cand.prob_up) * 100).toFixed(1)}%`
                      : 'جاري التدريب'}
                  </b>
                </div>
              </div>
            </div>

            <div className="opt-conviction-box">
              <div className="opt-conv-num num">
                {cand.gates_passed}/{cand.gates_total}
              </div>
              <div className="small muted">بوابات تأكيد</div>
              <div className="small num opt-conv-idx">مؤشر التوافق {cand.conviction_index.toFixed(0)}/99</div>
            </div>
          </div>

          <div className="opt-price-strip">
            <div>
              <span className="muted small">السعر اللايف</span>
              <div className="opt-live-price num">{fmtPrice(livePrice)}</div>
            </div>
            <div>
              <span className="muted small">تغير 24س</span>
              <div>
                <Pct v={liveChg} />
              </div>
            </div>
            <div>
              <span className="muted small">توقع AI (6س)</span>
              <div>
                <Pct v={er['6'] ?? null} />
              </div>
            </div>
            <div>
              <span className="muted small">توقع AI (24س)</span>
              <div>
                <Pct v={er['24'] ?? null} />
              </div>
            </div>
            {isNum(bt.win_rate) && (
              <div>
                <span className="muted small">نجاح Backtest</span>
                <div className={`num ${bt.win_rate >= 50 ? 'up' : 'down'}`}>
                  {bt.win_rate.toFixed(0)}% ({fmtNum(bt.trades, 0)} صفقة)
                </div>
              </div>
            )}
          </div>

          <div className="opt-tf-grid">
            {INTERVALS.map((iv) => {
              const snap = cand.timeframes?.[iv];
              const tr = snap?.trend ?? 'SIDEWAYS';
              return (
                <div key={iv} className="opt-tf-box">
                  <div className="small muted">{TF_LABEL[iv]}</div>
                  <div className={`trend trend-${tr.toLowerCase()}`}>
                    {tr === 'UP' ? '▲ ' : tr === 'DOWN' ? '▼ ' : '◆ '}
                    {trendLabel(tr)}
                  </div>
                  <div className="small muted num">
                    نتيجة {isNum(snap?.score) ? `${snap.score > 0 ? '+' : ''}${snap.score.toFixed(0)}` : '—'} • RSI{' '}
                    {fmtNum(snap?.rsi, 0)}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="opt-plan-grid">
            <div className="opt-plan-item">
              <span className="muted small">نقطة الدخول</span>
              <b className="num">{fmtPrice(tp.entry ?? livePrice)}</b>
            </div>
            <div className="opt-plan-item">
              <span className="muted small">وقف الخسارة الإلزامي</span>
              <b className="num down">
                {fmtPrice(tp.stop_loss)}{' '}
                {isNum(tp.entry) && isNum(tp.stop_loss) && tp.entry !== 0 && (
                  <span className="small">({fmtPct(((tp.stop_loss - tp.entry) / tp.entry) * 100)})</span>
                )}
              </b>
            </div>
            <div className="opt-plan-item">
              <span className="muted small">الهدف الأول (TP1)</span>
              <b className="num up">
                {fmtPrice(tp.take_profit_1)}{' '}
                {isNum(tp.entry) && isNum(tp.take_profit_1) && tp.entry !== 0 && (
                  <span className="small">({fmtPct(((tp.take_profit_1 - tp.entry) / tp.entry) * 100)})</span>
                )}
              </b>
            </div>
            <div className="opt-plan-item">
              <span className="muted small">الهدف الثاني (TP2)</span>
              <b className="num up">
                {fmtPrice(tp.take_profit_2)}{' '}
                {isNum(tp.entry) && isNum(tp.take_profit_2) && tp.entry !== 0 && (
                  <span className="small">({fmtPct(((tp.take_profit_2 - tp.entry) / tp.entry) * 100)})</span>
                )}
              </b>
            </div>
            <div className="opt-plan-item">
              <span className="muted small">العائد للمخاطرة</span>
              <b className="num">{isNum(tp.risk_reward) ? `1 : ${tp.risk_reward.toFixed(2)}` : '—'}</b>
            </div>
          </div>
        </div>

        {/* Right column: 6 Confirmation Gates Checklist */}
        <div className="opt-col">
          <div className="opt-gates-title">فحص بوابات التأكيد الستة المستقلة:</div>
          <div className="opt-gates">
            {cand.gates.map((g) => (
              <div key={g.id} className={`opt-gate ${g.passed ? 'passed' : 'failed'}`}>
                <span className="opt-gate-icon">{g.passed ? '✓' : '!'}</span>
                <div className="opt-gate-text">
                  <div className="opt-gate-label">{g.label}</div>
                  <div className="muted small">{g.detail}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="opt-cta-row">
            <Link id="btn-open-optimal-chart" to={`/coin/${cand.symbol}`} className="btn primary">
              فتح الجراف الحي ومسار التوقع لـ {cand.base} ←
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export function OptimalPickCard() {
  const { data, loading } = usePolling(api.optimal, 35_000);
  const [tab, setTab] = useState<'buy' | 'sell'>('buy');

  if (loading && !data) {
    return (
      <section className="card opt-card">
        <Loading text="بنفحص كل عملات Binance عبر 6 بوابات تأكيد و4 فريمات زمنية لاختيار الفرصة المثلى..." />
      </section>
    );
  }

  if (!data) return null;

  const activeCand = tab === 'buy' ? data.optimal_buy : data.optimal_sell;

  return (
    <section className="card opt-card" aria-label="الترشيح الأمثل الموحد">
      <div className="opt-head">
        <div>
          <div className="opt-kicker">
            🎯 الاختيار الأمثل الموحد (One Optimal Pick) • فحص <span className="num">{fmtNum(data.screened_coins, 0)}</span> عملة
          </div>
          <h2>{data.headline}</h2>
        </div>

        <div className="chips">
          <button
            id="opt-tab-buy"
            className={`chip ${tab === 'buy' ? 'active' : ''}`}
            onClick={() => setTab('buy')}
          >
            أفضل فرصة شراء {data.optimal_buy ? `(${data.optimal_buy.base})` : ''}
          </button>
          <button
            id="opt-tab-sell"
            className={`chip ${tab === 'sell' ? 'active' : ''}`}
            onClick={() => setTab('sell')}
          >
            أقوى إشارة بيع/خروج {data.optimal_sell ? `(${data.optimal_sell.base})` : ''}
          </button>
        </div>
      </div>

      {activeCand ? (
        <CandidateBody cand={activeCand} qualified={data.buy_qualified} mode={tab} />
      ) : (
        <div className="empty">جاري استكمال فحص الفريمات المتعددة...</div>
      )}

      <div className="opt-foot">
        {tab === 'buy' && data.runner_up_buys?.length > 0 && (
          <div className="opt-runners">
            <span className="muted small">البدائل التالية في الترتيب:</span>
            {data.runner_up_buys.map((r) => (
              <Link key={r.symbol} to={`/coin/${r.symbol}`} className="chip small">
                <b className="num">{r.base}</b>
                <span className="num muted">
                  ({r.gates_passed}/{r.gates_total})
                </span>
              </Link>
            ))}
          </div>
        )}
        <div className="opt-risk-note muted small">{data.risk_notice}</div>
      </div>
    </section>
  );
}
