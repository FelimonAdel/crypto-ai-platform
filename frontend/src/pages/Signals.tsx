import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { AdvisorHistory } from '../components/AdvisorHistory';
import { ErrorBox, Loading, Pct, RatioBar, ScoreBar, SignalBadge } from '../components/ui';
import { fmtNum, fmtPct, fmtPrice, fmtTime, isBuy, isNum, isSell, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useCentralBrain } from '../core/centralBrain';
import { useSignalFeed } from '../live/LiveContext';
import type { SignalRow } from '../types';

type SigFilter = 'all' | 'buy' | 'sell' | 'evaluated' | 'pending';

export function Signals() {
  const navigate = useNavigate();
  const {prices} = useCentralBrain();
  const { data, error, loading, refresh, setData } = usePolling(() => api.signals(150), 20_000);
  const [filter, setFilter] = useState<SigFilter>('all');
  const [query, setQuery] = useState('');

  const onNewSignal = useCallback(
    (sig: SignalRow) => {
      setData((prev) => {
        const list = prev ?? [];
        if (list.some((x) => x.id === sig.id)) return list;
        return [sig, ...list].slice(0, 200);
      });
    },
    [setData],
  );
  useSignalFeed(onNewSignal);

  const list = data ?? [];

  const summary = useMemo(() => {
    const evaluated = list.filter((s) => s.evaluated && isNum(s.outcome_pct));
    const wins = evaluated.filter((s) => (s.outcome_pct ?? 0) > 0).length;
    const avgOutcome = evaluated.length
      ? evaluated.reduce((acc, s) => acc + (s.outcome_pct ?? 0), 0) / evaluated.length
      : null;
    const buyCount = list.filter((s) => isBuy(s.signal)).length;
    const sellCount = list.filter((s) => isSell(s.signal)).length;
    return {
      total: list.length,
      evaluatedCount: evaluated.length,
      pendingCount: list.length - evaluated.length,
      winRate: evaluated.length ? (wins / evaluated.length) * 100 : null,
      avgOutcome,
      buyCount,
      sellCount,
    };
  }, [list]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return list.filter((s) => {
      if (q && !s.symbol.toUpperCase().includes(q)) return false;
      if (filter === 'buy') return isBuy(s.signal);
      if (filter === 'sell') return isSell(s.signal);
      if (filter === 'evaluated') return s.evaluated;
      if (filter === 'pending') return !s.evaluated;
      return true;
    });
  }, [list, query, filter]);

  const chips: { key: SigFilter; label: string; n: number }[] = [
    { key: 'all', label: 'الكل', n: summary.total },
    { key: 'buy', label: 'شراء', n: summary.buyCount },
    { key: 'sell', label: 'بيع', n: summary.sellCount },
    { key: 'evaluated', label: 'تم تقييمها', n: summary.evaluatedCount },
    { key: 'pending', label: 'قيد المتابعة', n: summary.pendingCount },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>سجل إشارات النموذج</h1>
          <p className="muted small">
            إشارات تاريخية قبل فحص المحفظة والمخاطر. افتح العملة لمراجعة القرار الحالي.
          </p>
        </div>
      </div>

      {error && <ErrorBox error={error} onRetry={refresh} />}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">إجمالي الإشارات</div>
          <div className="stat-value num">{fmtNum(summary.total, 0)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">شراء / بيع</div>
          <div className="stat-value num">
            <span className="up">{fmtNum(summary.buyCount, 0)}</span>
            <span className="muted"> / </span>
            <span className="down">{fmtNum(summary.sellCount, 0)}</span>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">تم تقييمها (6س)</div>
          <div className="stat-value num">{fmtNum(summary.evaluatedCount, 0)}</div>
          <div className="stat-sub muted small">قيد المتابعة: {fmtNum(summary.pendingCount, 0)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">نسبة نجاح الإشارات</div>
          <div className={`stat-value num ${isNum(summary.winRate) ? (summary.winRate >= 50 ? 'up' : 'down') : ''}`}>
            {isNum(summary.winRate) ? fmtPct(summary.winRate, 1, false) : '—'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">متوسط عائد الإشارة</div>
          <div className="stat-value num">
            <Pct v={summary.avgOutcome} />
          </div>
        </div>
      </div>

      <div className="card table-card">
        <div className="toolbar">
          <div className="chips">
            {chips.map((ch) => (
              <button
                key={ch.key}
                id={`sig-filter-${ch.key}`}
                className={`chip ${filter === ch.key ? 'active' : ''}`}
                onClick={() => setFilter(ch.key)}
              >
                {ch.label} <span className="num chip-n">{ch.n}</span>
              </button>
            ))}
          </div>
          <input
            id="signals-search"
            className="search"
            placeholder="🔍 فلتر بالعملة... (ETH)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {loading && !data ? (
          <Loading text="بنحمّل سجل الإشارات..." />
        ) : (
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  <th className="col-coin">العملة</th>
                  <th>الإشارة</th>
                  <th>سعر الإشارة</th>
                  <th>السعر الحالي</th>
                  <th>التحرك اللحظي</th>
                  <th className="col-score">قوة الإشارة</th>
                  <th>الثقة</th>
                  <th>الوقت</th>
                  <th>نتيجة التقييم (6س)</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => {
                  const base = s.symbol.endsWith('USDT') ? s.symbol.slice(0, -4) : s.symbol;
                  const liveP = prices[s.symbol]?.lastPrice ?? null;
                  const dir = isBuy(s.signal) ? 1 : isSell(s.signal) ? -1 : 0;
                  const liveMove =
                    isNum(liveP) && isNum(s.price) && s.price > 0 && dir !== 0
                      ? ((liveP - s.price) / s.price) * 100 * dir
                      : null;
                  return (
                    <tr key={s.id} className="coin-row" onClick={() => navigate(`/coin/${s.symbol}`)}>
                      <td className="col-coin">
                        <div className="coin-cell">
                          <span className="coin-avatar">{base.slice(0, 1)}</span>
                          <span className="coin-name">
                            <b className="num">{base}</b>
                            <span className="muted small num">/USDT</span>
                          </span>
                        </div>
                      </td>
                      <td>
                        <SignalBadge signal={s.signal} />
                      </td>
                      <td className="num">{fmtPrice(s.price)}</td>
                      <td className="num muted-2">{fmtPrice(liveP)}</td>
                      <td>
                        <Pct v={liveMove} />
                      </td>
                      <td className="col-score">
                        <ScoreBar score={s.score} />
                      </td>
                      <td>
                        <RatioBar v={s.confidence} />
                      </td>
                      <td>
                        <div className="sig-time">
                          <span>{timeAgo(s.created_at)}</span>
                          <span className="muted small num">{fmtTime(s.created_at)}</span>
                        </div>
                      </td>
                      <td>
                        {s.evaluated && isNum(s.outcome_pct) ? (
                          <span className={`outcome-pill ${s.outcome_pct >= 0 ? 'win' : 'loss'}`}>
                            <Pct v={s.outcome_pct} />
                          </span>
                        ) : (
                          <span className="pending-pill">⏳ قيد المتابعة</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <div className="empty">
                مفيش إشارات مطابقة حالياً — المحرك بيفحص كل العملات ويسجل أي إشارة جديدة فور ظهورها
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ marginTop: 18 }}>
        <AdvisorHistory />
      </div>
    </div>
  );
}
