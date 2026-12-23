import { useState } from 'react';
import type { OrSolution } from '../types';

const ACTION_CLS = {
  BUY: 'sig-buy',
  SELL: 'sig-sell',
  WAIT: 'sig-hold',
} as const;

const SENT_AR: Record<'bullish' | 'bearish' | 'neutral', { label: string; cls: string }> = {
  bullish: { label: 'إيجابي', cls: 'sig-buy' },
  bearish: { label: 'سلبي', cls: 'sig-sell' },
  neutral: { label: 'محايد', cls: 'sig-hold' },
};

const GRADE_STYLE: Record<'S+' | 'A' | 'B' | 'C', { bg: string; color: string; border: string }> = {
  'S+': { bg: 'rgba(14, 203, 129, 0.2)', color: '#0ecb81', border: 'rgba(14, 203, 129, 0.6)' },
  A: { bg: 'rgba(240, 185, 11, 0.18)', color: '#f0b90b', border: 'rgba(240, 185, 11, 0.55)' },
  B: { bg: 'rgba(56, 189, 248, 0.16)', color: '#38bdf8', border: 'rgba(56, 189, 248, 0.5)' },
  C: { bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1', border: 'rgba(148, 163, 184, 0.4)' },
};

export function OrSolutionCard({ or: sol, defaultOpen = false }: { or: OrSolution; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const actCls = ACTION_CLS[sol.optimal_action];
  const grade = sol.grade ?? (sol.optimal_action === 'WAIT' ? 'C' : 'B');
  const gStyle = GRADE_STYLE[grade];
  const convPct = typeof sol.conviction_pct === 'number' ? Math.round(sol.conviction_pct) : null;

  return (
    <div className="or-card">
      <div className="or-head">
        <div>
          <div className="or-eyebrow">⚙️ محرك بحوث العمليات الصارم (OR v3 • شرط +4%)</div>
          <div className="or-title">{sol.headline}</div>
        </div>
        <div className="or-badges-row">
          <span
            className="or-grade-badge"
            style={{ background: gStyle.bg, color: gStyle.color, borderColor: gStyle.border }}
            title={sol.grade_label ?? ''}
          >
            {grade}
          </span>
          <span className={`sig-badge ${actCls}`} style={{ fontSize: '1rem', padding: '7px 16px' }}>
            {sol.optimal_action_ar}
          </span>
        </div>
      </div>

      {convPct !== null && (
        <div className="or-conviction-box">
          <div className="sc-head small">
            <span>
              مؤشر الإجماع الصارم
              {typeof sol.agree_count === 'number' && typeof sol.total_sources === 'number'
                ? ` • ${sol.agree_count}/${sol.total_sources} مصادر متفقة`
                : ''}
            </span>
            <b className="num" style={{ color: gStyle.color }}>{convPct}%</b>
          </div>
          <div className="weights-bar" style={{ height: 10 }}>
            <div style={{ width: `${Math.min(95, convPct)}%`, background: gStyle.color, height: '100%' }} />
          </div>
          {sol.grade_label && <div className="small" style={{ color: gStyle.color, fontWeight: 600 }}>{sol.grade_label}</div>}
          <div className="or-honest-note">
            ملاحظة علمية: الحد الأقصى لأي مؤشر إحصائي هو 95% — وشرط الهدف ≥ +4% يصفّي الفرص الصغيرة ولا يضمن الربح.
          </div>
        </div>
      )}

      <p className="or-why">{sol.why}</p>

      {sol.nomination_reasons && sol.nomination_reasons.length > 0 && (
        <div className="or-reasons-box">
          <div className="or-reasons-title">
            {sol.optimal_action === 'BUY'
              ? '🎯 ليه العملة دي اترشحت للشراء؟'
              : sol.optimal_action === 'SELL'
                ? '⚠️ ليه التحذير بالبيع / الخروج؟'
                : '🛡️ ليه المحرك اختار الانتظار؟'}
          </div>
          <ul className="or-reasons-list">
            {sol.nomination_reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="or-bars-grid">
        <div className="or-metric">
          <div className="sc-head small">
            <span>مؤشر التناقض بين المدارس</span>
            <b className="num">{Math.round(sol.conflict_pct)}%</b>
          </div>
          <div className="weights-bar" style={{ height: 10 }}>
            <div
              style={{
                width: `${Math.min(100, sol.conflict_pct)}%`,
                background:
                  sol.conflict_pct <= 28
                    ? '#10b981'
                    : sol.conflict_pct <= 52
                      ? '#f59e0b'
                      : '#ef4444',
                height: '100%',
              }}
            />
          </div>
          <div className="muted small">{sol.conflict_label}</div>
        </div>

        <div className="or-metric">
          <div className="sc-head small">
            <span>ترجيح القوى الموزون</span>
            <b className="num">
              <span className="up">شراء {sol.bull_weight_pct}%</span> /{' '}
              <span className="down">بيع {sol.bear_weight_pct}%</span>
            </b>
          </div>
          <div className="weights-bar" style={{ height: 10 }}>
            <div className="whale-long" style={{ width: `${sol.bull_weight_pct}%` }} />
            <div className="whale-short" style={{ width: `${sol.bear_weight_pct}%` }} />
          </div>
          <div className="muted small">القائد الأعلى تأثيراً: {sol.top_driver}</div>
        </div>
      </div>

      <div className="or-utilities">
        {(['BUY', 'WAIT', 'SELL'] as const).map((k) => {
          const isBest = sol.optimal_action === k;
          const ok = sol.feasible_actions.includes(k);
          const lbl = k === 'BUY' ? 'اشتري' : k === 'SELL' ? 'بيع' : 'انتظر';
          return (
            <div key={k} className={`or-util-box ${isBest ? 'best' : ''} ${!ok ? 'blocked' : ''}`}>
              <span className="small muted">منفعة «{lbl}»</span>
              <b className="num">{sol.utilities[k] >= 0 ? '+' : ''}{sol.utilities[k]}</b>
              <span className="small">{isBest ? '★ الحل الأمثل' : ok ? 'ممكن' : 'مستبعد بالقيد'}</span>
            </div>
          );
        })}
      </div>

      <button type="button" className="btn ghost small" onClick={() => setOpen((v) => !v)}>
        {open
          ? 'إخفاء تحليل كل مدرسة والقيود والأخبار ▲'
          : 'عرض تحليل كل مدرسة + الأوزان الإحصائية + القيود + الأخبار ▼'}
      </button>

      {open && (
        <div className="or-details">
          <div className="or-sub-title">📊 مقارنة كل المدارس والأخبار والمزاج العام (مين الأقرب للصواب وليه):</div>
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  <th>المصدر</th>
                  <th>رأيه</th>
                  <th>الوزن المُحسّن (OR)</th>
                  <th>المساهمة</th>
                  <th>سبب الوزن التاريخي</th>
                </tr>
              </thead>
              <tbody>
                {sol.sources.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{row.name}</div>
                      <div className="muted small">{row.role}</div>
                    </td>
                    <td>
                      <span className={`sig-badge ${ACTION_CLS[row.verdict]}`}>{row.opinion}</span>
                    </td>
                    <td className="num">{row.weight_pct}%</td>
                    <td className={`num ${row.contribution > 0 ? 'up' : row.contribution < 0 ? 'down' : ''}`}>
                      {row.contribution >= 0 ? '+' : ''}
                      {row.contribution}
                    </td>
                    <td className="muted small">{row.why_weight}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="or-sub-title">✅ القيود الصارمة في نموذج التحسين (Feasibility Constraints):</div>
          <div className="or-constraints">
            {sol.constraints.map((c) => (
              <div key={c.id} className={`or-constraint ${c.passed ? 'pass' : 'fail'}`}>
                <span>{c.passed ? '✓' : '✕'}</span>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{c.label}</div>
                  <div className="muted small">{c.detail}</div>
                </div>
              </div>
            ))}
          </div>

          {sol.news_headlines.length > 0 && (
            <>
              <div className="or-sub-title">📰 أبرز الأخبار الحية الداخلة في القرار:</div>
              <div className="or-news-list">
                {sol.news_headlines.map((h, i) => {
                  const st = SENT_AR[h.sentiment] ?? SENT_AR.neutral;
                  return (
                    <a
                      key={i}
                      href={h.link}
                      target="_blank"
                      rel="noreferrer"
                      className="or-news-item"
                    >
                      <span className={`sig-badge ${st.cls}`}>{st.label}</span>
                      <span className="or-news-title">{h.title}</span>
                    </a>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
