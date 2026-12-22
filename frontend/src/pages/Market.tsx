import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { CoinDecisionPicker } from '../components/CoinDecisionPicker';
import { ExclusiveAdvisorCard } from '../components/ExclusiveAdvisorCard';
import { OptimalPickCard } from '../components/OptimalPickCard';
import { ErrorBox, Loading, Pct, RatioBar, SignalBadge } from '../components/ui';
import { fmtNum, fmtPct, fmtPrice, fmtVolume, isBuy, isNum, isSell, timeAgo, trendLabel } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useWatchlist } from '../hooks/useWatchlist';
import { computeCoinForecasts, type CoinForecastBundle, type HorizonForecast } from '../edge/forecasts';
import { useLive, useTickers } from '../live/LiveContext';
import type { CoinRow, Ticker } from '../types';

type SortKey =
  | 'optimalPct'
  | 'symbol'
  | 'price'
  | 'change_24h'
  | 'quote_volume'
  | 'signal'
  | 'score'
  | 'm5'
  | 'm10'
  | 'h1'
  | 'd1'
  | 'd10'
  | 'rsi'
  | 'trend';

type Filter = 'all' | 'best' | 'favs' | 'hot' | 'buy' | 'sell' | 'hold' | 'pending';

const TREND_RANK: Record<string, number> = { UP: 3, SIDEWAYS: 2, DOWN: 1 };

const COLUMNS: { key: SortKey; label: string; cls?: string }[] = [
  { key: 'symbol', label: 'العملة', cls: 'col-coin' },
  { key: 'price', label: 'السعر' },
  { key: 'signal', label: 'القرار %' },
  { key: 'h1', label: 'توقع 1س' },
  { key: 'd1', label: 'توقع 1ي' },
  { key: 'm5', label: 'توقع 5د' },
  { key: 'm10', label: 'توقع 10د' },
  { key: 'd10', label: 'توقع 10ي' },
  { key: 'change_24h', label: '24س' },
  { key: 'quote_volume', label: 'الحجم' },
  { key: 'rsi', label: 'RSI' },
  { key: 'trend', label: 'الاتجاه' },
];

type EnrichedCoin = CoinRow & { fc: CoinForecastBundle };

const GROUP_RANK: Record<'BUY' | 'WAIT' | 'SELL', number> = { BUY: 300, WAIT: 200, SELL: 100 };

function sortValue(c: EnrichedCoin, k: SortKey): number | string | null {
  switch (k) {
    case 'symbol':
      return c.symbol;
    case 'optimalPct':
      return c.fc.optimalPct;
    case 'm5':
      return c.fc.m5.pct;
    case 'm10':
      return c.fc.m10.pct;
    case 'h1':
      return c.fc.h1.pct;
    case 'd1':
      return c.fc.d1.pct;
    case 'd10':
      return c.fc.d10.pct;
    case 'signal':
      return c.signal ? GROUP_RANK[c.fc.actionGroup] + c.fc.optimalPct : null;
    case 'trend':
      return c.trend ? TREND_RANK[c.trend] ?? 0 : null;
    default: {
      const v = c[k];
      return isNum(v) ? v : null;
    }
  }
}

function ForecastCell({ h }: { h: HorizonForecast }) {
  return (
    <td className="fc-cell" title={h.price !== null ? `السعر المتوقع: ${fmtPrice(h.price)}` : ''}>
      <div className="fc-stack">
        <Pct v={h.pct} />
        {h.price !== null && <span className="fc-price muted num">{fmtPrice(h.price)}</span>}
      </div>
    </td>
  );
}

function mergeTicker(c: CoinRow, t: Ticker): CoinRow {
  return {
    ...c,
    price: isNum(t.price) ? t.price : c.price,
    change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
    quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
    high_24h: isNum(t.high_24h) ? t.high_24h : c.high_24h,
    low_24h: isNum(t.low_24h) ? t.low_24h : c.low_24h,
  };
}

function rsiClass(r: number | null) {
  if (!isNum(r)) return '';
  if (r >= 70) return 'down';
  if (r <= 30) return 'up';
  return '';
}

const Row = memo(function Row({
  c,
  fav,
  onToggleFav,
  onOpen,
}: {
  c: EnrichedCoin;
  fav: boolean;
  onToggleFav: (s: string) => void;
  onOpen: (s: string) => void;
}) {
  const prev = useRef(c.price);
  const [flash, setFlash] = useState<'' | 'flash-up' | 'flash-down'>('');
  useEffect(() => {
    const p = prev.current;
    prev.current = c.price;
    if (!isNum(p) || !isNum(c.price) || p === c.price) return;
    setFlash(c.price > p ? 'flash-up' : 'flash-down');
    const t = window.setTimeout(() => setFlash(''), 800);
    return () => window.clearTimeout(t);
  }, [c.price]);

  const pending = !c.signal && !isNum(c.score);
  const optCls = c.fc.isBest
    ? c.fc.actionGroup === 'BUY'
      ? 'sig-buy'
      : 'sig-sell'
    : c.fc.actionGroup === 'BUY'
      ? 'up'
      : c.fc.actionGroup === 'SELL'
        ? 'down'
        : 'muted';
  return (
    <tr onClick={() => onOpen(c.symbol)} className="coin-row">
      <td className="col-coin">
        <div className="coin-cell">
          <button
            type="button"
            className={`fav-btn ${fav ? 'on' : ''}`}
            title={fav ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFav(c.symbol);
            }}
          >
            {fav ? '★' : '☆'}
          </button>
          <span className="coin-avatar">{c.base?.slice(0, 1) ?? '?'}</span>
          <span className="coin-name">
            <b className="num">{c.base || c.symbol}</b>
            <span className="muted small num">/USDT</span>
          </span>
        </div>
      </td>
      <td className={`num price-cell ${flash}`}>{fmtPrice(c.price)}</td>
      <td>
        {pending ? (
          <span className="muted small">جاري التحليل...</span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
            <SignalBadge signal={c.signal} />
            <span className={`num small ${optCls}`} style={{ fontWeight: 700, paddingInline: 2 }}>
              {c.fc.isBest ? `🏆 ${c.fc.optimalPct.toFixed(0)}%` : `${c.fc.optimalPct.toFixed(0)}%`}
            </span>
          </div>
        )}
      </td>
      <ForecastCell h={c.fc.h1} />
      <ForecastCell h={c.fc.d1} />
      <ForecastCell h={c.fc.m5} />
      <ForecastCell h={c.fc.m10} />
      <ForecastCell h={c.fc.d10} />
      <td>
        <Pct v={c.change_24h} />
      </td>
      <td className="num muted-2">{fmtVolume(c.quote_volume)}</td>
      <td className={`num ${rsiClass(c.rsi)}`}>{fmtNum(c.rsi, 1)}</td>
      <td>
        <span className={`trend trend-${(c.trend ?? 'none').toLowerCase()}`}>
          {c.trend === 'UP' ? '▲ ' : c.trend === 'DOWN' ? '▼ ' : c.trend === 'SIDEWAYS' ? '◆ ' : ''}
          {trendLabel(c.trend)}
        </span>
      </td>
    </tr>
  );
});

function StatCard({ label, value, sub, cls }: { label: string; value: React.ReactNode; sub?: React.ReactNode; cls?: string }) {
  return (
    <div className={`stat-card ${cls ?? ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value num">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Market() {
  const navigate = useNavigate();
  const tickers = useTickers();
  const { conn } = useLive();
  const { data, error, loading, refresh } = usePolling(api.overview, 30_000);

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('signal');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showAll, setShowAll] = useState(false);
  const [showOptimal, setShowOptimal] = useState(false);
  const { favorites, toggle: toggleFav, isFav } = useWatchlist();

  // Merge live tickers into rows, reusing merged objects when nothing changed (keeps memo rows cheap)
  const cache = useRef(new Map<string, { c: CoinRow; t: Ticker; m: CoinRow }>());
  const merged = useMemo(() => {
    if (!data?.coins) return [] as CoinRow[];
    const next = new Map<string, { c: CoinRow; t: Ticker; m: CoinRow }>();
    const out = data.coins.map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      const hit = cache.current.get(c.symbol);
      if (hit && hit.c === c && hit.t === t) {
        next.set(c.symbol, hit);
        return hit.m;
      }
      const m = mergeTicker(c, t);
      next.set(c.symbol, { c, t, m });
      return m;
    });
    cache.current = next;
    return out;
  }, [data, tickers]);

  const enriched = useMemo<EnrichedCoin[]>(
    () => merged.map((c) => ({ ...c, fc: computeCoinForecasts(c) })),
    [merged],
  );

  const counts = useMemo(() => {
    let buy = 0,
      sell = 0,
      hold = 0,
      pending = 0,
      favs = 0,
      hot = 0,
      best = 0;
    for (const c of enriched) {
      if (c.fc.isBest) best++;
      if (favorites.includes(c.symbol)) favs++;
      if (Math.abs(c.change_24h ?? 0) >= 4 && (c.quote_volume ?? 0) >= 5_000_000) hot++;
      if (isBuy(c.signal)) buy++;
      else if (isSell(c.signal)) sell++;
      else if (c.signal === 'HOLD') hold++;
      else pending++;
    }
    return { buy, sell, hold, pending, favs, hot, best, all: enriched.length };
  }, [enriched, favorites]);

  const rows = useMemo(() => {
    const q = deferredQuery.trim().toUpperCase();
    let list = enriched;
    if (q) list = list.filter((c) => c.symbol.includes(q) || (c.base ?? '').toUpperCase().includes(q));
    if (filter !== 'all') {
      list = list.filter((c) =>
        filter === 'best'
          ? c.fc.isBest
          : filter === 'favs'
            ? favorites.includes(c.symbol)
            : filter === 'hot'
              ? Math.abs(c.change_24h ?? 0) >= 4 && (c.quote_volume ?? 0) >= 5_000_000
              : filter === 'buy'
                ? isBuy(c.signal)
                : filter === 'sell'
                  ? isSell(c.signal)
                  : filter === 'hold'
                    ? c.signal === 'HOLD'
                    : !c.signal,
      );
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va === null && vb === null) return 0;
      if (va === null) return 1; // nulls always last
      if (vb === null) return -1;
      if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb)) * dir;
      return (va - vb) * dir;
    });
  }, [enriched, deferredQuery, filter, sortKey, sortDir, favorites]);

  const onSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir(k === 'symbol' ? 'asc' : 'desc');
    }
  };

  const onOpen = useMemo(() => (s: string) => navigate(`/coin/${s}`), [navigate]);

  const stats = data?.stats;
  const chips: { key: Filter; label: string; n: number }[] = [
    { key: 'best', label: '🏆 الأفضل جداً', n: counts.best },
    { key: 'all', label: 'الكل', n: counts.all },
    { key: 'buy', label: 'شراء', n: counts.buy },
    { key: 'sell', label: 'بيع', n: counts.sell },
    { key: 'hold', label: 'انتظار', n: counts.hold },
    { key: 'favs', label: '⭐ المفضلة', n: counts.favs },
    { key: 'hot', label: '🔥 تحركات قوية', n: counts.hot },
  ];
  if (counts.pending) chips.push({ key: 'pending', label: 'جاري التحليل', n: counts.pending });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>السوق</h1>
          <p className="muted small">
            كل عملات USDT مع تحليل فني وذكاء اصطناعي • آخر تحديث{' '}
            <span className="num">{data ? timeAgo(data.updated_at) : '—'}</span>
            {conn === 'open' && <span className="live-pill">● لايف</span>}
          </p>
        </div>
      </div>

      {error && <ErrorBox error={error} onRetry={refresh} />}

      <ExclusiveAdvisorCard coins={merged} />

      <div className="opt-collapse-bar">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setShowOptimal((v) => !v)}
        >
          {showOptimal ? 'إخفاء تفاصيل بوابات الفحص الستة ▲' : 'عرض تفاصيل بوابات الفحص الستة (Optimal Pick) ▼'}
        </button>
      </div>
      {showOptimal && <OptimalPickCard />}

      <CoinDecisionPicker coins={merged} />

      <div className="stats-grid">
        <StatCard label="إجمالي العملات" value={stats ? fmtNum(stats.total, 0) : '—'} />
        <StatCard
          label="تم تحليلها"
          value={stats ? fmtNum(stats.analyzed, 0) : '—'}
          sub={
            stats && stats.total ? (
              <RatioBar v={stats.analyzed / stats.total} color="var(--accent)" />
            ) : undefined
          }
        />
        <StatCard
          label="طالعة / نازلة"
          cls="split"
          value={
            stats ? (
              <>
                <span className="up">{fmtNum(stats.gainers, 0)}</span>
                <span className="muted"> / </span>
                <span className="down">{fmtNum(stats.losers, 0)}</span>
              </>
            ) : (
              '—'
            )
          }
          sub={
            stats && stats.gainers + stats.losers > 0 ? (
              <div className="split-bar">
                <div className="split-up" style={{ width: `${(stats.gainers / (stats.gainers + stats.losers)) * 100}%` }} />
              </div>
            ) : undefined
          }
        />
        <StatCard label="إشارات شراء" cls="buy" value={stats ? <span className="up">{fmtNum(stats.buy_signals, 0)}</span> : '—'} />
        <StatCard label="إشارات بيع" cls="sell" value={stats ? <span className="down">{fmtNum(stats.sell_signals, 0)}</span> : '—'} />
      </div>

      <div className="card table-card">
        <div className="toolbar">
          <div className="chips">
            {chips.map((ch) => (
              <button
                key={ch.key}
                className={`chip ${filter === ch.key ? 'active' : ''} chip-${ch.key}`}
                onClick={() => {
                  setFilter(ch.key);
                  if (ch.key === 'best') {
                    setSortKey('optimalPct');
                    setSortDir('desc');
                  }
                }}
              >
                {ch.label} <span className="num chip-n">{ch.n}</span>
              </button>
            ))}
          </div>
          <div className="toolbar-right">
            <select
              className="search sort-select"
              value={sortKey}
              onChange={(e) => {
                setSortKey(e.target.value as SortKey);
                setSortDir('desc');
              }}
              aria-label="ترتيب من الأعلى للأقل"
            >
              <option value="signal">ترتيب: اشتري ← انتظر ← بيع (الأعلى للأقل)</option>
              <option value="optimalPct">ترتيب: قوة الفرز المبدئي (AI) ↓</option>
              <option value="h1">ترتيب: توقع ساعة ↓</option>
              <option value="d1">ترتيب: توقع يوم ↓</option>
              <option value="m5">ترتيب: توقع 5 دقايق ↓</option>
              <option value="m10">ترتيب: توقع 10 دقايق ↓</option>
              <option value="d10">ترتيب: توقع 10 أيام ↓</option>
              <option value="change_24h">ترتيب: التغير 24س ↓</option>
              <option value="quote_volume">ترتيب: الحجم ↓</option>
            </select>
            <input
              className="search"
              placeholder="🔍 دوّر على عملة... (BTC)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div
          className="small muted"
          style={{
            marginBottom: 10,
            padding: '8px 12px',
            borderRadius: 10,
            background: 'rgba(240, 185, 11, 0.08)',
            border: '1px solid rgba(240, 185, 11, 0.22)',
            lineHeight: 1.5,
          }}
        >
          💡 <b>ليه ممكن تلاقي فرق بين الجدول والكارت اللي فوق؟</b> الجدول بيعرض <b>فرز مبدئي سريع</b> (لتصفية 520 عملة في لحظة).{' '}
          القرار النهائي المعتمد هو كارت <b>OR v2 فوق</b> لأنه بيفحص لايف 4 فريمات + الحيتان + الأخبار + دفتر الأوامر.
        </div>

        {loading && !data ? (
          <Loading text="بنجيب بيانات السوق..." />
        ) : (
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  {COLUMNS.map((col) => (
                    <th
                      key={col.key}
                      className={`${col.cls ?? ''} sortable ${sortKey === col.key ? 'sorted' : ''}`}
                      onClick={() => onSort(col.key)}
                    >
                      {col.label}
                      <span className="sort-ind">{sortKey === col.key ? (sortDir === 'desc' ? '▼' : '▲') : ''}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(showAll || deferredQuery.trim() ? rows : rows.slice(0, 60)).map((c) => (
                  <Row
                    key={c.symbol}
                    c={c}
                    fav={isFav(c.symbol)}
                    onToggleFav={toggleFav}
                    onOpen={onOpen}
                  />
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <div className="empty">مفيش عملات مطابقة</div>}
          </div>
        )}
        <div className="table-foot muted small">
          عرض{' '}
          <span className="num">{showAll || deferredQuery.trim() ? rows.length : Math.min(60, rows.length)}</span> من{' '}
          <span className="num">{rows.length}</span> عملة •{' '}
          {!deferredQuery.trim() && rows.length > 60 && (
            <button
              type="button"
              className="btn ghost small"
              style={{ marginInline: 8 }}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'عرض أول 60 فقط' : `عرض الكل (${rows.length})`}
            </button>
          )}
          متوسط التغير:{' '}
          <span className="num">
            {fmtPct(merged.length ? merged.reduce((s, c) => s + (c.change_24h ?? 0), 0) / merged.length : null)}
          </span>
        </div>
      </div>
    </div>
  );
}
