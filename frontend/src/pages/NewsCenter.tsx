import { useMemo, useState } from 'react';
import { fetchSnapshotExtra } from '../edge/snapshotExtra';
import { ErrorBox, Loading } from '../components/ui';
import { fmtTime } from '../format';
import { usePolling } from '../hooks/usePolling';

const SENT_AR = {
  bullish: { label: 'إيجابي', cls: 'sig-buy' },
  bearish: { label: 'سلبي', cls: 'sig-sell' },
  neutral: { label: 'محايد', cls: 'sig-hold' },
} as const;

export function NewsCenter() {
  const q = usePolling(fetchSnapshotExtra, 120_000);
  const [tab, setTab] = useState<'all' | 'news' | 'analysts'>('all');
  const [sent, setSent] = useState<'all' | 'bullish' | 'bearish' | 'neutral'>('all');
  const [search, setSearch] = useState('');

  const items = useMemo(() => {
    const news = (q.data?.news?.headlines ?? []).map((h) => ({ ...h, bucket: 'news' as const }));
    const analysts = (q.data?.news?.analysts?.headlines ?? []).map((h) => ({ ...h, bucket: 'analyst' as const }));
    const seen = new Set<string>();
    const combined = [...news, ...analysts].filter((h) => {
      if (seen.has(h.title)) return false;
      seen.add(h.title);
      return true;
    });
    const kw = search.trim().toLowerCase();
    return combined
      .filter((h) => (tab === 'news' ? h.bucket === 'news' : tab === 'analysts' ? h.bucket === 'analyst' : true))
      .filter((h) => (sent === 'all' ? true : h.sentiment === sent))
      .filter((h) => (!kw ? true : h.title.toLowerCase().includes(kw) || (h.source ?? '').toLowerCase().includes(kw)))
      .sort((a, b) => (b.published_at ?? 0) - (a.published_at ?? 0));
  }, [q.data, tab, sent, search]);

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>📰 مركز الأخبار والمحللين العالميين</h1>
          <p className="muted small">
            10 مصادر مجانية حية (6 أخبار عاجلة + 4 تقارير محللين) مع تصنيف المشاعر والعملات المذكورة وتاريخ النشر.
          </p>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className={`btn small ${tab === 'all' ? 'primary' : 'ghost'}`} onClick={() => setTab('all')}>الكل</button>
          <button type="button" className={`btn small ${tab === 'news' ? 'primary' : 'ghost'}`} onClick={() => setTab('news')}>أخبار عاجلة</button>
          <button type="button" className={`btn small ${tab === 'analysts' ? 'primary' : 'ghost'}`} onClick={() => setTab('analysts')}>تقارير المحللين</button>
          <select className="search" value={sent} onChange={(e) => setSent(e.target.value as typeof sent)} style={{ maxWidth: 160 }}>
            <option value="all">كل التصنيفات</option>
            <option value="bullish">إيجابي فقط</option>
            <option value="bearish">سلبي فقط</option>
            <option value="neutral">محايد فقط</option>
          </select>
          <input
            className="search"
            placeholder="🔍 ابحث (BTC, ETF, SEC...)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1, minWidth: 180 }}
          />
        </div>
      </div>

      {q.error && !q.data && <ErrorBox error={q.error} onRetry={q.refresh} />}
      {q.loading && !q.data && <Loading text="جاري تحميل الأخبار الحية..." />}

      <div className="felo-vetted-list">
        {items.map((h, i) => {
          const st = SENT_AR[h.sentiment] ?? SENT_AR.neutral;
          return (
            <a
              key={`${h.link}-${i}`}
              href={h.link}
              target="_blank"
              rel="noreferrer"
              className="felo-vetted-card"
            >
              <div className="felo-vetted-head">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className={`sig-badge ${st.cls}`}>{st.label}</span>
                  <span className="small muted">{h.source || (h.bucket === 'analyst' ? 'تحليل' : 'خبر')}</span>
                  <span className="small muted num">{h.published_at ? fmtTime(h.published_at) : ''}</span>
                </div>
                <span className="small muted">{h.bucket === 'analyst' ? '📊 محلل عالمي' : '📰 خبر'}</span>
              </div>
              <div style={{ marginTop: 6, fontWeight: 700, lineHeight: 1.5 }}>{h.title}</div>
              {h.coins && h.coins.length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {h.coins.map((c) => (
                    <span key={c} className="sig-badge sig-hold num">{c}</span>
                  ))}
                </div>
              )}
            </a>
          );
        })}
        {!q.loading && !items.length && (
          <div className="card empty">لا توجد أخبار مطابقة للبحث حالياً — يتم التحديث كل 30 دقيقة في السحابة.</div>
        )}
      </div>
    </div>
  );
}
