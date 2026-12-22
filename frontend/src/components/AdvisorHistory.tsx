import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtPct, fmtPrice, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import type { AdvisorHistoryResponse, TelegramStatus } from '../types';
import { ErrorBox, Loading } from './ui';

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  OPEN: { text: 'مفتوحة', cls: 'pending-pill' },
  HIT_TP1: { text: 'حققت الهدف 1', cls: 'outcome-pill win' },
  HIT_TP2: { text: 'حققت الهدف 2', cls: 'outcome-pill win' },
  HIT_SL: { text: 'ضربت الوقف', cls: 'outcome-pill loss' },
};

export function AdvisorHistory() {
  const histQ = usePolling<AdvisorHistoryResponse>(() => api.advisorHistory(50), 60_000, []);
  const tgQ = usePolling<TelegramStatus>(() => api.telegramStatus(), 120_000, []);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const sendTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await api.telegramTest();
      setTestMsg(res.message);
    } catch (e) {
      setTestMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const s = histQ.data?.summary;
  const items = histQ.data?.items ?? [];

  return (
    <div className="stack-gap">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>سجل أداء المستشار الحصري (Track Record)</h2>
            <p className="muted small">
              كل قرار شراء أو بيع بيطلعه المستشار الحصري بيتسجل تلقائي ويتابع نتيجته لايف قدام الهدف أو وقف الخسارة.
            </p>
          </div>
          <button type="button" className="btn ghost small" onClick={histQ.refresh}>
            تحديث
          </button>
        </div>

        {s && (
          <div className="stats-grid" style={{ marginBottom: 14 }}>
            <div className="stat-card">
              <div className="stat-label">إجمالي القرارات</div>
              <div className="stat-val num">{s.total}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">مفتوحة الآن</div>
              <div className="stat-val num">{s.open}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">نسبة النجاح</div>
              <div className="stat-val num up">{s.win_rate_pct !== null ? `${s.win_rate_pct}%` : '—'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">متوسط النتيجة</div>
              <div className={`stat-val num ${(s.avg_pnl_pct ?? 0) >= 0 ? 'up' : 'down'}`}>
                {s.avg_pnl_pct !== null ? fmtPct(s.avg_pnl_pct) : '—'}
              </div>
            </div>
          </div>
        )}

        {histQ.error && !histQ.data && <ErrorBox error={histQ.error} onRetry={histQ.refresh} />}
        {histQ.loading && !histQ.data ? (
          <Loading text="جاري تحميل سجل المستشار..." />
        ) : items.length === 0 ? (
          <div className="empty">
            لسه مفيش قرارات شراء/بيع متسجلة — لما المستشار الحصري يطلع قرار جديد (غير «انتظر») هيتسجل هنا تلقائياً.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  <th>العملة</th>
                  <th>القرار</th>
                  <th>سعر الدخول</th>
                  <th>الوقف / الهدف</th>
                  <th>الحالة</th>
                  <th>النتيجة</th>
                  <th>الوقت</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => {
                  const st = STATUS_LABEL[r.status] ?? { text: r.status, cls: 'pending-pill' };
                  return (
                    <tr key={r.id}>
                      <td>
                        <Link to={`/coin/${r.symbol}`} className="coin-link num">
                          {r.base || r.symbol.replace('USDT', '')}/USDT
                        </Link>
                      </td>
                      <td>
                        <span className={`sig-badge ${r.action === 'BUY' ? 'sig-buy' : 'sig-sell'}`}>
                          {r.action === 'BUY' ? 'اشتري' : 'بيع'}
                        </span>
                      </td>
                      <td className="num">{fmtPrice(r.entry)}</td>
                      <td className="num small">
                        <span className="down">{r.stop_loss ? fmtPrice(r.stop_loss) : '—'}</span>
                        {' / '}
                        <span className="up">{r.tp1 ? fmtPrice(r.tp1) : '—'}</span>
                      </td>
                      <td>
                        <span className={st.cls}>{st.text}</span>
                      </td>
                      <td className={`num ${(r.pnl_pct ?? 0) > 0 ? 'up' : (r.pnl_pct ?? 0) < 0 ? 'down' : ''}`}>
                        {r.pnl_pct !== null ? fmtPct(r.pnl_pct) : '—'}
                      </td>
                      <td className="muted small">{timeAgo(r.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card tg-card">
        <div className="card-head">
          <div>
            <h3>🔔 تنبيهات Telegram الفورية</h3>
            <p className="muted small">
              {tgQ.data?.configured
                ? 'التنبيهات مفعّلة — أول ما المستشار الحصري يغيّر قراره هيوصلك إشعار فوري على تليجرام.'
                : 'عشان توصلك قرارات المستشار الحصري على تليجرام تلقائي: ضيف المتغيرين TELEGRAM_BOT_TOKEN وTELEGRAM_CHAT_ID في إعدادات Environment على Render.'}
            </p>
          </div>
          {tgQ.data?.configured && (
            <button type="button" className="btn primary small" onClick={sendTest} disabled={testing}>
              {testing ? 'جاري الإرسال...' : 'إرسال رسالة اختبار'}
            </button>
          )}
        </div>
        {testMsg && <div className="small" style={{ marginTop: 8 }}>{testMsg}</div>}
      </section>
    </div>
  );
}
