import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownUp, ChartCandlestick, Grid2x2, Search } from 'lucide-react';
import { ActionTag, CoinMark, Delta, Favorite, ForecastValue, PairName, matches } from '../components/DeskUI';
import { useCentralBrain } from '../core/centralBrain';
import { projection } from '../edge/scenarios';
import { fmtPrice, fmtVolume, fmtNum, fmtTime } from '../format';
import { usable } from '../live/quotes';
import type { CoinRow } from '../types';

export function MarketTable({ compact = false }: { compact?: boolean }) {
  const b = useCentralBrain(),
    en = b.lang === 'en';
  const [filter, set] = useState('all');
  const [query, search] = useState('');
  const [limit, more] = useState(40);
  const [sort, order] = useState({ key: 'volume', sign: -1 });
  const options = [
    ['all', en ? 'All' : 'الكل'],
    ['fav', en ? 'Favorites' : 'المفضلة'],
    ['up', en ? 'Gainers' : 'الصاعدة'],
    ['down', en ? 'Losers' : 'الهابطة'],
    ['scan', en ? 'Analyzed' : 'قرار جاهز'],
    ['buy', en ? 'Buy' : 'شراء'],
    ['sell', en ? 'Sell' : 'بيع'],
  ];
  const columns = [
    ['base', en ? 'Asset' : 'العملة'],
    ['price', en ? 'Price' : 'السعر'],
    ['change', en ? '24h' : 'تغيّر 24س'],
    ['volume', en ? 'Volume' : 'حجم 24س'],
    ['day', en ? '24h outlook' : 'توقع 24س'],
    ['action', en ? 'Decision' : 'القرار'],
    ...(compact
      ? []
      : [
          ['rsi', 'RSI'],
          ['hour', en ? '1h outlook' : 'توقع ساعة'],
          ['time', en ? 'Quote time' : 'وقت السعر'],
        ]),
  ];
  const rows = b.coins.filter((c) => {
    if (query && !matches(c.base, query)) return false;
    const d = b.decisions[c.symbol];
    switch (filter) {
      case 'fav':
        return b.portfolio.watchedSymbols.includes(c.symbol);
      case 'up':
        return (c.change_24h ?? 0) > 0;
      case 'down':
        return (c.change_24h ?? 0) < 0;
      case 'scan':
        return !!d;
      case 'buy':
        return d?.action === 'BUY';
      case 'sell':
        return d?.action.includes('SELL');
      default:
        return true;
    }
  });
  const expected = (c: CoinRow, h: 1 | 24) =>
    usable(b.prices[c.symbol]) && !b.aiStatus?.metrics?.drift_alert ? (projection(c, h)?.fromNow ?? null) : null;
  const value = (c: CoinRow) => {
    switch (sort.key) {
      case 'change':
        return c.change_24h;
      case 'price':
        return c.price;
      case 'day':
        return expected(c, 24);
      case 'hour':
        return expected(c, 1);
      case 'base':
        return c.base;
      case 'rsi':
        return c.rsi;
      case 'action':
        return b.decisions[c.symbol]?.action;
      case 'time':
        return b.prices[c.symbol]?.exchangeTs;
      default:
        return c.quote_volume;
    }
  };
  rows.sort((a, c) => {
    const x = value(a),
      y = value(c);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return sort.sign * (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y));
  });
  return (
    <section className={'panel market-grid ' + (compact ? 'compact' : '')}>
      <div className="desk-between">
        <h2>
          <ChartCandlestick />
          {compact ? (en ? 'Market watch' : 'متابعة السوق') : en ? 'Spot pairs' : 'أزواج التداول'}{' '}
          <span className="desk-count">{rows.length}</span>
        </h2>
        {compact ? (
          <Link className="desk-text-link" to="/market">
            {en ? 'All pairs →' : 'عرض الكل ←'}
          </Link>
        ) : (
          <label className="desk-input">
            <Search size={16} />
            <input
              aria-label="Search"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                more(40);
              }}
              placeholder={en ? 'Search coins' : 'ابحث باسم العملة'}
            />
          </label>
        )}
      </div>
      <div className="desk-filters">
        {options.slice(0, compact ? 4 : undefined).map(([v, label]) => (
          <button
            key={v}
            aria-pressed={filter === v}
            onClick={() => {
              set(v);
              more(40);
              order({ key: v === 'up' || v === 'down' ? 'change' : 'volume', sign: v === 'down' ? 1 : -1 });
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="desk-table">
        <div className="desk-tr desk-th">
          {columns.map(([key, l]) => (
            <button
              className={'col-' + key}
              key={key}
              onClick={() => order({ key, sign: sort.key === key ? -sort.sign : -1 })}
            >
              {l}
              {sort.key === key ? <span>{sort.sign > 0 ? '↑' : '↓'}</span> : <ArrowDownUp size={11} />}
            </button>
          ))}
        </div>
        {rows.slice(0, compact ? 5 : limit).map((c) => {
          const p = b.prices[c.symbol],
            ok = usable(p);
          return (
            <div className="desk-tr" key={c.symbol}>
              <div className="desk-group col-base">
                <Favorite symbol={c.symbol} />
                <Link className="row-link" to={'/coin/' + c.symbol}>
                  <CoinMark base={c.base} size={27} />
                  <PairName base={c.base} />
                </Link>
              </div>
              <bdi dir="ltr" className="col-price">
                {fmtPrice(c.price)}
                {!ok && <small className="late">{en ? ' Saved' : ' محفوظ'}</small>}
              </bdi>
              <span className="col-change">
                <Delta value={c.change_24h} />
              </span>
              <bdi dir="ltr" className="col-volume">
                {fmtVolume(c.quote_volume)}
              </bdi>
              <span className="col-day">
                <ForecastValue n={expected(c, 24)} />
              </span>
              <span className="col-action">
                <ActionTag d={b.decisions[c.symbol]} en={en} />
              </span>
              {!compact && (
                <>
                  <bdi className="col-rsi">{fmtNum(c.rsi, 1)}</bdi>
                  <span className="col-hour">
                    <ForecastValue n={expected(c, 1)} />
                  </span>
                  <bdi className={'col-time ' + (!ok ? 'late' : '')}>{fmtTime(p?.exchangeTs)}</bdi>
                </>
              )}
            </div>
          );
        })}
      </div>
      {!rows.length && (
        <p className="desk-empty">
          {!b.coins.length
            ? en
              ? 'Market data unavailable'
              : 'بيانات السوق غير متاحة حالياً'
            : en
              ? 'No matching pairs'
              : 'مفيش عملات مطابقة'}
        </p>
      )}
      {!compact && rows.length > limit && (
        <button className="btn ghost" onClick={() => more(limit + 40)}>
          {en ? 'Show more' : 'عرض المزيد'}
        </button>
      )}
      {!compact && (
        <p className="muted">
          {en
            ? 'Open a pair to run the full check. A dash means no current decision or forecast.'
            : 'افتح أي عملة لفحصها بالتفصيل. الشرطة معناها إن القرار أو التوقع مش متاح حالياً. التوقعات محسوبة من وقت تحليل النموذج.'}
        </p>
      )}
    </section>
  );
}

export function Market() {
  const { lang, generatedAt } = useCentralBrain();
  const en = lang === 'en';
  return (
    <div className="desk-page">
      <div className="desk-between desk-title">
        <div>
          <h1>{en ? 'Spot market' : 'سوق العملات'}</h1>
          <span className="muted">
            Binance Spot · {en ? 'Last model update' : 'آخر تحليل'} <bdi>{fmtTime(generatedAt)}</bdi>
          </span>
        </div>
        <Link to="/heatmap" className="btn ghost">
          <Grid2x2 size={16} />
          {en ? 'Heatmap' : 'خريطة السوق'}
        </Link>
      </div>
      <MarketTable />
    </div>
  );
}
