import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowUpLeft,
  Bot,
  ChartCandlestick,
  ChartSpline,
  ChevronDown,
  Clock3,
  Layers3,
  Pause,
  Search,
  Send,
  ShieldCheck,
  Star,
  WalletCards,
} from 'lucide-react';
import { createChart, ColorType, type UTCTimestamp } from 'lightweight-charts';
import { labels, type Station } from './store';
import { why, type Decision } from './engine';
export const fmt = (n: number | null | undefined, d = 2) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: Math.min(d, 2) });
export const price = (n?: number | null) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumSignificantDigits: 9 });
export const pct = (n?: number | null) => (n == null || !Number.isFinite(n) ? '—' : fmt(n * 100) + '%');
export const time = (ts?: number) =>
  ts
    ? new Date(ts * 1000).toLocaleString('en-GB', {
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';
export const color = (x?: number | null) => (!x ? '' : x > 0 ? 'up' : 'down');
export function Stat({ name, v, tone = '' }: { name: string; v: ReactNode; tone?: string }) {
  return (
    <div className="stat">
      <span>{name}</span>
      <b className={tone} dir="auto">
        {v}
      </b>
    </div>
  );
}
export function PairName({ symbol, s }: { symbol: string; s: Station }) {
  const pair = s.feed.pairs[symbol];
  const base = pair?.base ?? symbol.replace(/USDT$/, '');
  return (
    <span className="pairName" dir="ltr">
      <i className={'coin ' + (['BTC', 'ETH', 'SOL', 'BNB'].includes(base) ? base : '')}>
        {base === 'BTC' ? '₿' : base === 'ETH' ? '♦' : base === 'SOL' ? '≋' : base.slice(0, 1)}
      </i>
      <b>
        {base}
        <small> / {pair?.quote ?? 'USDT'}</small>
      </b>
    </span>
  );
}
const arH: Record<string, string> = {
  '5': '٥ د',
  '15': '١٥ د',
  '30': '٣٠ د',
  '60': 'ساعة',
  '240': '٤ ساعات',
  '1440': 'يوم',
  '4320': '٣ أيام',
  '7200': '٥ أيام',
  '10080': 'أسبوع',
  '43200': '٣٠ يوم',
};
export const hz = (s: Station, h: number) =>
  s.ar ? arH[h] : h < 60 ? h + 'm' : h < 1440 ? h / 60 + 'h' : h / 1440 + 'd';
export const action = (s: Station, d: Decision) =>
  labels[d.action][s.lang] + (d.from ? ' ' + d.from + ' → ' : ' ') + d.symbol;
function Chart({ s, compact = false }: { s: Station; compact?: boolean }) {
  const { feed: f, focus, chart, period, interval, tr: t } = s;
  const [candle, mode] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const px = f.prices[focus],
    pair = f.pairs[focus];
  const live = useRef<(p: number) => void>();
  useEffect(() => {
    if (!host.current || !chart) return;
    const area = createChart(host.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8fa5b6',
        fontFamily: 'Inter Variable, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: '#1e2b37' } },
      timeScale: { timeVisible: !['1d', '1w'].includes(period), borderVisible: false },
      rightPriceScale: { borderVisible: false },
      handleScroll: { vertTouchDrag: false },
    });
    const step = pair?.tick || 0.00000001;
    const opts = {
      priceFormat: {
        type: 'price' as const,
        minMove: step,
        precision: Math.max(0, Math.ceil(-Math.log10(step))),
      },
    };
    const last = chart.bars[chart.bars.length - 1];
    const span = last.time - chart.bars[chart.bars.length - 2].time;
    const rows = chart.bars.slice(-90).map((b) => ({ ...b, time: b.time as UTCTimestamp }));
    if (candle) {
      const series = area.addCandlestickSeries({
        ...opts,
        upColor: '#3ddcba',
        downColor: '#ff728c',
        wickUpColor: '#3ddcba',
        wickDownColor: '#ff728c',
        borderVisible: false,
      });
      series.setData(rows);
    } else {
      const line = area.addAreaSeries({
        ...opts,
        lineColor: '#45e2c6',
        lineWidth: 2,
        topColor: 'rgba(52,221,188,.30)',
        bottomColor: 'rgba(52,221,188,0)',
      });
      line.setData(rows.map((r) => ({ time: r.time, value: r.close })));
      live.current = (p) => {
        if (Date.now() / 1000 - last.time < 2 * span)
          line.update({ time: (last.time + span) as UTCTimestamp, value: p });
      };
      if (px) live.current(px);
    }
    area.timeScale().fitContent();
    return () => {
      live.current = undefined;
      area.remove();
    };
  }, [chart, candle, pair?.tick, !!px]);
  useEffect(() => {
    if (px) live.current?.(px);
  }, [px]);
  const change = f.ticks[focus]?.change_24h;
  return (
    <section className="box chart">
      <div className="line">
        <button
          className="bare"
          onClick={() => {
            if (location.hash === '#market') {
              window.scrollTo(0, 0);
              document.querySelector<HTMLInputElement>('.search input')?.focus();
            } else location.hash = 'market';
          }}
        >
          <PairName s={s} symbol={focus} />
          <ChevronDown size={16} />
        </button>
        <button aria-label={t('غيّر الرسم', 'Toggle chart')} onClick={() => mode(!candle)}>
          {candle ? <ChartSpline /> : <ChartCandlestick />}
        </button>
      </div>
      <div className="quote" dir="ltr">
        <strong data-price={focus}>{price(px)}</strong>
        <span className={color(change)}>
          {px && change != null ? (change > 0 ? '+' : '') + fmt(change) + '% · 24h' : '—'}
        </span>
      </div>
      <div dir="ltr" className="periods">
        {['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'].map((p) => (
          <button key={p} className={period === p ? 'on' : ''} onClick={() => interval(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className={compact ? 'plot short' : 'plot'} dir="ltr" ref={host}>
        {!chart && <span>{t('في انتظار شموع Binance', 'Waiting for Binance candles')}</span>}
      </div>
      <div className="line tiny">
        <span>
          {t('آخر شمعة مقفولة', 'Last closed bar')} ·{' '}
          {chart
            ? time(2 * chart.bars[chart.bars.length - 1].time - chart.bars[chart.bars.length - 2].time)
            : '—'}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView ↗
        </a>
      </div>
    </section>
  );
}
function Assistant({ s }: { s: Station }) {
  const { tr: t, decision: d, feed, lang, value } = s;
  const [question, ask] = useState(''),
    [input, edit] = useState('');
  const m = feed.research?.memory,
    latest = m?.recent[0];
  const answer = () => {
    if (/كسب|خسر|ربح|profit|pnl|خسار/i.test(question))
      return (
        t('صافي النتيجة بعد تقدير رسوم الخروج', 'Estimated total P&L after exit fees') +
        ' ' +
        fmt(value.total) +
        ' ' +
        s.quote
      );
    if (/توقع|صح|غلط|accuracy|learn|اتعلم/i.test(question))
      return latest
        ? t('آخر نتيجة مسجّلة', 'Last settled') +
            ' ' +
            latest.symbol +
            ' · ' +
            hz(s, latest.horizon) +
            ' · ' +
            (latest.correct ? t('الاتجاه صح', 'Correct') : t('الاتجاه غلط', 'Incorrect')) +
            ' · ' +
            t('السعر المتوقع والفعلي', 'Forecast vs actual') +
            ' ' +
            price(latest.predicted) +
            ' / ' +
            price(latest.actual) +
            ' · ' +
            t('تغيير النموذج محتاج اختبار منفصل.', 'A model change needs separate validation.')
        : t('لسه مفيش توقعات متقيّمة.', 'No settled forecasts yet.');
    if (/غيرت|change/i.test(question))
      return (
        (s.last
          ? t('قبل كده ', 'Previously ') + action(s, s.last) + ' · ' + why[s.last.reason][lang] + ' → '
          : '') +
        action(s, d) +
        ' · ' +
        why[d.reason][lang]
      );
    if (/خطر|مخاطر|risk/i.test(question))
      return (
        t('التراجع من أعلى قيمة مرصودة', 'Observed drawdown') +
        ' ' +
        pct(value.drawdown) +
        ' · ' +
        t('حد خسارة المركز', 'Position loss threshold') +
        ' ' +
        s.risk.stop +
        '% · ' +
        why[d.reason][lang]
      );
    return (
      action(s, d) +
      ' · ' +
      why[d.reason][lang] +
      (d.amount ? ' · ' + fmt(d.amount) + ' USDT' : '') +
      (/\d|[٠-٩]/.test(question)
        ? t(' عدّل رصيد المحفظة لو المبلغ اتغير.', ' Update your wallet when the balance changes.')
        : '')
    );
  };
  return (
    <section className="box assistant">
      <div className="line">
        <h3>
          <Bot /> {t('اسأل فيلو', 'Ask FELO')}
        </h3>
        <small>{t('من سجلّك والقرار الحالي', 'From your ledger & decision')}</small>
      </div>
      <div className="chips">
        {[
          t('ليه القرار ده؟', 'Why this decision?'),
          t('أنا كسبت كام؟', 'My profit?'),
          t('آخر توقع صح؟', 'Last forecast?'),
          t('ليه غيرت رأيك؟', 'Decision change?'),
        ].map((q) => (
          <button key={q} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      {question && (
        <div className="answer">
          <b>{question}</b>
          <p>{answer()}</p>
        </div>
      )}
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input.trim());
          edit('');
        }}
      >
        <input
          maxLength={240}
          placeholder={t('اسأل عن قرارك أو مخاطرتك…', 'Ask about your decision or risk…')}
          value={input}
          onChange={(e) => edit(e.target.value)}
        />
        <button aria-label={t('اسأل', 'Ask')}>
          <Send />
        </button>
      </form>
    </section>
  );
}
function Dial({ d }: { d: Decision }) {
  return (
    <div className="dial" aria-hidden>
      <svg viewBox="0 0 160 160">
        <circle cx="80" cy="80" r="73" strokeDasharray="1 6" strokeWidth="5" />
        <circle cx="80" cy="80" r="60" />
        <circle cx="80" cy="80" r="47" strokeDasharray="80 20" strokeWidth="2" />
      </svg>
      {d.action === 'WAIT' ? <Pause fill="currentColor" /> : <ShieldCheck />}
    </div>
  );
}
export function Home({ s }: { s: Station }) {
  const { tr: t, decision: d, lang, feed: f } = s;
  const tone = ['BUY', 'SWITCH', 'HOLD'].includes(d.action)
    ? 'up'
    : ['REDUCE', 'SELL'].includes(d.action)
      ? 'down'
      : 'gold';
  const account = s.wallet.books.USDT,
    v = markHome(s);
  return (
    <>
      <div className="duo">
        <section className={'box hero ' + tone}>
          <div className="line">
            <div className="tag">
              <ShieldCheck />
              {t('قرار واحد', 'One decision')} · SPOT
            </div>
            <small dir="ltr">24h &nbsp; / &nbsp; USDT</small>
          </div>
          <div className="headline">
            <div>
              <h1 data-decision={d.action}>{labels[d.action][lang]}</h1>
              {d.symbol && (
                <b dir="ltr">
                  {d.from && d.from + ' → '}
                  {d.symbol} · {price(f.prices[d.symbol])}
                </b>
              )}
            </div>
            <Dial d={d} />
          </div>
          <p className="reason">{why[d.reason][lang]}</p>
          {d.reason === 'capital' && (
            <a className="primary" href="#portfolio">
              <WalletCards />
              {t('سجّل فلوسك', 'Record holdings')}
            </a>
          )}
          {d.reason === 'offline' && <button onClick={f.retry}>{t('إعادة الاتصال', 'Reconnect')}</button>}
          {(d.amount || d.stop) && (
            <div className="stats">
              {d.from && (
                <>
                  <Stat name={t('بيع من ', 'Sell units of ') + d.from} v={price(d.sellQty)} />
                  <Stat name={t('ارتباط ٧ أيام', '7d correlation')} v={fmt(d.correlation, 3)} />
                </>
              )}
              <Stat name={t('المبلغ', 'Amount')} v={fmt(d.amount)} />
              <Stat
                name={d.from ? t('شراء من ', 'Buy units of ') + d.symbol : t('الكمية', 'Quantity')}
                v={price(d.qty)}
              />
              <Stat name={t('الدخول', 'Entry')} v={price(d.entry)} />
              <Stat name={t('الهدف', 'Target')} v={price(d.target)} />
              <Stat name={t('حد الخروج', 'Stop')} v={price(d.stop)} />
              <Stat name={t('تكلفة تقديرية', 'Est. cost')} v={fmt(d.cost)} />
              <Stat name={t('ربح محتمل', 'Potential gain')} v={fmt(d.profit)} tone="up" />
              <Stat name={t('خسارة متوقعة عند الوقف', 'Loss at stop')} v={fmt(d.loss)} tone="down" />
              <Stat name={t('احتمال الصعود', 'P(up)')} v={pct(d.p)} />
            </div>
          )}
          <details>
            <summary>{t('إمتى القرار يتغيّر؟', 'What could change this?')}</summary>
            <p>
              {d.reason === 'offline' || d.reason === 'stale'
                ? t('لما يرجع الاتصال ويتأكد وقت السعر والتحليل.', 'When data and timestamps recover.')
                : t(
                    'لو المركز عدى حد الخسارة، أو ظهر بديل مؤهل يغطي الرسوم والمخاطرة. وقف الخسارة تقديري ومفيش أوامر تلقائية.',
                    'On a risk breach or a validated edge after costs. Stops are estimates. No automatic orders.',
                  )}
            </p>
            {s.last && (
              <p>
                {t('القرار السابق', 'Previous decision')} · {action(s, s.last)} · {why[s.last.reason][lang]}
              </p>
            )}
            <small dir="ltr">
              {d.status} · {d.id} · v{d.version ?? '—'}
            </small>
          </details>
          <div className="line tail">
            <span>
              <Clock3 />
              {t('وقت القرار', 'Issued')} {time(d.issued).slice(-8)}
            </span>
            <span>
              {d.status === 'BLOCKED'
                ? t('التوصية متوقفة', 'Blocked')
                : t('صالح حتى ', 'Valid until ') + time(d.expires).slice(-8)}
            </span>
          </div>
        </section>
        <Chart s={s} compact />
      </div>
      <div className="strip box">
        <Stat name={t('قيمة المحفظة', 'Equity')} v={fmt(v.equity) + ' USDT'} />
        <Stat name={t('سيولة متاحة', 'Available cash')} v={fmt(account.cash)} />
        <Stat name={t('صافي الربح والخسارة', 'Net P&L')} tone={color(v.total)} v={fmt(v.total)} />
        <a href="#portfolio">
          {t('محفظتي', 'My wallet')}
          <ArrowUpLeft />
        </a>
      </div>
      <div className="duo lower">
        <Assistant s={s} />
        <section className="box">
          <div className="line">
            <h3>
              <Activity />
              {t('متابعتي', 'Watchlist')}
            </h3>
            <a href="#market">{t('السوق كله', 'All pairs')} ↗</a>
          </div>
          {s.wallet.watch.length === 0 && (
            <p>{t('اختار النجمة جنب أي زوج في السوق.', 'Star any market pair to add it.')}</p>
          )}
          {s.wallet.watch.slice(0, 5).map((sym) => (
            <button key={sym} className="watch" onClick={() => s.focusOn(sym)}>
              <PairName s={s} symbol={sym} />
              <b data-price={sym} dir="ltr">
                {price(f.prices[sym])}
              </b>
              <span dir="ltr" className={color(f.ticks[sym]?.change_24h)}>
                {f.prices[sym] ? fmt(f.ticks[sym]?.change_24h) + '%' : '—'}
              </span>
            </button>
          ))}
        </section>
      </div>
    </>
  );
}
import { mark } from './ledger';
function markHome(s: Station) {
  return mark(s.wallet.books.USDT, s.feed.prices, (s.risk.fee + s.risk.slip) / 100);
}
export function Market({ s }: { s: Station }) {
  const { tr: t, feed: f } = s;
  const [filter, search] = useState(''),
    [quote, setQ] = useState(''),
    [sort, order] = useState('volume'),
    [limit, more] = useState(40);
  const pairs = Object.values(f.pairs);
  const pick = pairs.filter(
    (r) =>
      (!quote || r.quote === quote) &&
      r.symbol.includes(filter.toUpperCase().replace('/', '').trim()) &&
      (sort !== 'stars' || s.wallet.watch.includes(r.symbol)),
  );
  const score = (sym: string) =>
    !f.prices[sym]
      ? -Infinity
      : sort === 'up'
        ? (f.ticks[sym]?.change_24h ?? 0)
        : sort === 'down'
          ? -(f.ticks[sym]?.change_24h ?? 0)
          : (f.ticks[sym]?.quote_volume ?? 0);
  pick.sort((a, b) =>
    sort === 'volume' && !quote && a.quote !== b.quote
      ? a.quote === 'USDT'
        ? -1
        : b.quote === 'USDT'
          ? 1
          : a.quote.localeCompare(b.quote)
      : score(b.symbol) - score(a.symbol),
  );
  return (
    <>
      <section className="box">
        <h3>
          <Layers3 />
          {t('أزواج التداول النشطة', 'Active Spot pairs')} · {pairs.length}
        </h3>
        <div className="filters">
          <label className="search">
            <Search />
            <input
              placeholder={t('دوّر على عملة أو زوج', 'Search pairs')}
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select aria-label="Quote" value={quote} onChange={(e) => setQ(e.target.value)}>
            <option value="">{t('كل العملات', 'All quotes')}</option>
            {[...new Set(pairs.map((r) => r.quote))].sort().map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
          <select aria-label="Order" value={sort} onChange={(e) => order(e.target.value)}>
            <option value="volume">{t('حجم كل سوق', 'Volume by quote')}</option>
            <option value="up">{t('الأعلى صعودًا', 'Gainers')}</option>
            <option value="down">{t('الأعلى هبوطًا', 'Losers')}</option>
            <option value="stars">{t('متابعتي', 'Watchlist')}</option>
          </select>
        </div>
        <div className="heat">
          {pick
            .filter((i) => f.prices[i.symbol])
            .slice(0, 8)
            .map((i) => (
              <button
                key={i.symbol}
                className={color(f.ticks[i.symbol].change_24h)}
                onClick={() => s.focusOn(i.symbol)}
              >
                <b>{i.symbol}</b>
                <span dir="ltr">{fmt(f.ticks[i.symbol].change_24h)}%</span>
              </button>
            ))}
        </div>
      </section>
      <Chart s={s} />
      <section className="box">
        <div className="marketrow tiny">
          <span>★</span>
          <span>
            {t('الزوج', 'Pair')} ({pick.length})
          </span>
          <span>{t('السعر', 'Price')}</span>
          <span>24h</span>
          <span>{t('الحجم بعملة التسعير', 'Quote volume')}</span>
        </div>
        {pick.slice(0, limit).map((r) => {
          const x = r.symbol,
            px = f.prices[x],
            c = f.ticks[x]?.change_24h;
          return (
            <div key={x} className={'marketrow ' + (s.focus === x ? 'selected' : '')}>
              <button
                className="bare"
                aria-label={'Watch ' + x}
                disabled={!!s.bridge}
                onClick={() => s.toggle(x)}
              >
                <Star
                  className={s.wallet.watch.includes(x) ? 'gold' : ''}
                  fill={s.wallet.watch.includes(x) ? 'currentColor' : 'none'}
                />
              </button>
              <button
                className="bare"
                onClick={() => {
                  s.focusOn(x);
                  window.scrollTo(0, 0);
                }}
              >
                <PairName s={s} symbol={x} />
              </button>
              <b data-price={x} dir="ltr">
                {price(px)}
              </b>
              <span dir="ltr" className={px ? color(c) : ''}>
                {px ? fmt(c) + '%' : '—'}
              </span>
              <span dir="ltr">{px ? fmt(f.ticks[x]?.quote_volume, 0) : '—'}</span>
            </div>
          );
        })}
        {!pick.length && (
          <p>
            {f.connected
              ? t('مفيش أزواج مطابقة', 'No matching pairs')
              : t('قائمة التداول غير متاحة', 'Pair list unavailable')}
          </p>
        )}
        {pick.length > limit && (
          <button onClick={() => more(limit + 60)}>{t('عرض المزيد', 'Show more')}</button>
        )}
      </section>
    </>
  );
}
export { Chart };
