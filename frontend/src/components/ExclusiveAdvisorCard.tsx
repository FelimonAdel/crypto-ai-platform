import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtPrice, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLive, useTickers } from '../live/LiveContext';
import type { AdvisorDecision } from '../types';
import { ErrorBox, Loading } from './ui';
import { RiskCalculator } from './RiskCalculator';
import { OrSolutionCard } from './OrSolutionCard';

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

export function ExclusiveAdvisorCard() {
  const { advisor: liveAdvisor, conn } = useLive();
  const tickers = useTickers();
  const advQ = usePolling<AdvisorDecision>(() => api.advisor(), 30_000, []);

  // Prefer whichever is fresher: WebSocket push or polled snapshot
  const d =
    liveAdvisor && (!advQ.data || liveAdvisor.updated_at >= advQ.data.updated_at)
      ? liveAdvisor
      : advQ.data;

  if (advQ.error && !d) return <ErrorBox error={advQ.error} onRetry={advQ.refresh} />;
  if (!d) {
    return (
      <section className="card adv-card">
        <Loading text="المستشار الحصري بيفحص كل العملات الآن لاستخراج قرار واحد نهائي..." />
      </section>
    );
  }

  const meta = ACTION_META[d.action];
  const livePrice = d.symbol ? tickers[d.symbol]?.price ?? d.price : d.price;

  return (
    <section className={`card adv-card ${meta.cls}`}>
      <div className="adv-head">
        <div>
          <div className="adv-eyebrow">
            <span className={`live-dot ${conn === 'open' ? 'on' : ''}`} />
            <span>المستشار الحصري — قرار واحد فقط لايف</span>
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
                    {a.opinion || (a.verdict === 'BUY' ? 'رأيي: شراء' : a.verdict === 'SELL' ? 'رأيي: بيع' : 'رأيي: انتظار')}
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
          تم فحص <b className="num">{d.screened_coins}</b> عملة على Binance
          {d.fear_greed ? ` • مزاج السوق: ${d.fear_greed}` : ''}
          {d.model_version ? ` • AI v${d.model_version}` : ''}
        </span>
        <button className="btn ghost small" onClick={advQ.refresh} type="button">
          تحديث القرار الآن
        </button>
      </div>
    </section>
  );
}
