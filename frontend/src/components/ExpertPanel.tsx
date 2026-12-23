import { isNum } from '../format';
import type { CoinDecision, ExpertSchool, WhaleData } from '../types';

const VERDICT_AR: Record<ExpertSchool['verdict'], { label: string; cls: string }> = {
  BUY: { label: 'رأيي: شراء ▲', cls: 'sig-buy' },
  SELL: { label: 'رأيي: بيع ▼', cls: 'sig-sell' },
  WAIT: { label: 'رأيي: انتظار ◆', cls: 'sig-hold' },
};

export function WhaleBar({ whales, symbol }: { whales: WhaleData; symbol: string }) {
  if (!whales?.available || !isNum(whales.whale_long_pct)) return null;
  const longP = whales.whale_long_pct;
  const shortP = whales.whale_short_pct ?? 100 - longP;
  const tk = whales.taker_buy_sell_ratio;
  const fr = whales.funding_rate_pct;

  return (
    <div className="whale-strip">
      <div className="whale-main">
        <div className="sc-head">
          <span>🐋 تمركز كبار المتداولين في عقود Binance ({symbol})</span>
          <span className="num small">
            شراء <b className="up">{longP.toFixed(1)}%</b> مقابل بيع <b className="down">{shortP.toFixed(1)}%</b>
          </span>
        </div>
        <div className="weights-bar">
          <div className="whale-long" style={{ width: `${longP}%` }}>
            Long {longP.toFixed(0)}%
          </div>
          <div className="whale-short" style={{ width: `${shortP}%` }}>
            Short {shortP.toFixed(0)}%
          </div>
        </div>
      </div>

      <div className="whale-metrics">
        <div>
          <span className="muted small">نسبة الحيتان L/S</span>
          <b className={`num ${(whales.whale_ratio ?? 1) >= 1.1 ? 'up' : (whales.whale_ratio ?? 1) <= 0.9 ? 'down' : ''}`}>
            {isNum(whales.whale_ratio) ? `${whales.whale_ratio.toFixed(2)}x` : '—'}
          </b>
        </div>
        <div>
          <span className="muted small">السيولة الهجومية Taker</span>
          <b className={`num ${isNum(tk) ? (tk >= 1.03 ? 'up' : tk <= 0.97 ? 'down' : '') : ''}`}>
            {isNum(tk) ? `${tk.toFixed(2)}x` : '—'}
          </b>
        </div>
        <div>
          <span className="muted small">معدل التمويل Funding</span>
          <b className="num">{isNum(fr) ? `${fr > 0 ? '+' : ''}${fr.toFixed(4)}%` : '—'}</b>
        </div>
        {isNum(whales.retail_long_pct) && (
          <div>
            <span className="muted small">شراء الأفراد</span>
            <b className="num">{whales.retail_long_pct.toFixed(1)}%</b>
          </div>
        )}
      </div>
    </div>
  );
}

export function ExpertPanel({ decision }: { decision: CoinDecision }) {
  return (
    <div className="experts-wrap">
      <WhaleBar whales={decision.whales} symbol={decision.base} />

      <div className="experts-grid">
        {decision.schools.map((sc) => {
          const v = VERDICT_AR[sc.verdict];
          return (
            <div key={sc.id} className="expert-card">
              <div className="expert-head">
                <div>
                  <div className="expert-name">{sc.name}</div>
                  <div className="muted small">{sc.role}</div>
                </div>
                <span className={`sig-badge ${v.cls}`}>{sc.opinion || v.label}</span>
              </div>

              <p className="expert-summary">{sc.summary}</p>

              {sc.points.length > 0 && (
                <ul className="expert-points">
                  {sc.points.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
