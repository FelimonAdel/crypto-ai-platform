import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CandlestickChart, ChartSpline, ChevronDown, Expand, Minimize2, SlidersHorizontal } from 'lucide-react';
import {
  ColorType,
  CrosshairMode,
  createChart,
  LineStyle,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { api } from '../api';
import { useCentralBrain } from '../core/centralBrain';
import { fmtPrice, fmtVolume, priceDecimals, fmtTime } from '../format';
import { loadSnapshot } from '../edge/engine';
import { usePolling } from '../hooks/usePolling';
import { INTERVALS, type Interval, type Kline } from '../types';
import { useLiveKline } from '../live/LiveContext';
import { usable } from '../live/quotes';
import { CoinMark, Delta, Favorite, Fresh, PairName, SearchPairs } from './DeskUI';

const step = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
const minutes = (time: number) =>
  new Date(time * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const day = (time: number) =>
  new Date(time * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const green = '#26dfb2',
  red = '#ff657c';
const toUTC = (ts: number) => ts as UTCTimestamp;

export function useHistory(symbol: string) {
  const [backup, setBackup] = useState<Kline[]>([]);
  useEffect(() => {
    let active = true;
    void loadSnapshot().then((snap) => {
      if (!active) return;
      const rows = snap?.hourly?.[symbol] ?? [];
      setBackup(
        rows
          .filter((r) => r.length === 6 && r.every(Number.isFinite))
          .map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })),
      );
    });
    return () => {
      active = false;
    };
  }, [symbol]);
  const query = usePolling(() => api.klines(symbol, '1h', 280), 60_000, [symbol]);
  return { ...query, bars: query.data ?? backup, backup: !query.data && backup.length > 0 };
}

export function Spark({ symbol, negative }: { symbol: string; negative: boolean }) {
  const { bars } = useHistory(symbol);
  const id = 'fill' + symbol;
  const values = bars.slice(-25).map((b) => b.close);
  if (values.length < 2) return <div className="spark-placeholder" />;
  const min = Math.min(...values),
    range = Math.max(...values) - min;
  const path = values
    .map(
      (n, i) =>
        (i ? 'L' : 'M') +
        ((i * 100) / (values.length - 1)).toFixed(2) +
        ' ' +
        (range ? 32 - ((n - min) / range) * 28 : 18).toFixed(2),
    )
    .join('');
  return (
    <svg
      className="desk-spark"
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      style={{ color: negative ? red : green }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="100%">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + 'L100 40H0Z'} fill={'url(#' + id + ')'} />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Canvas({
  bars,
  tail,
  last,
  interval,
  candles,
}: {
  bars: Kline[];
  tail: Kline;
  last?: number;
  interval: Interval;
  candles: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const update = useRef<(bar: Kline) => void>();
  const decimals = priceDecimals(tail?.close);
  useEffect(() => {
    const el = host.current;
    if (!el || !bars.length) return;
    const c = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8a98ad',
        fontFamily: 'Inter Variable, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: '#222d3b', style: LineStyle.Dashed } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: {
        borderVisible: false,
        rightOffset: 3,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (t: Time) =>
          interval === '1d' || new Date(+t * 1000).getUTCHours() === 0 ? day(+t) : minutes(+t),
      },
      localization: { timeFormatter: (t: Time) => fmtTime(+t) },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#687b90' }, horzLine: { color: '#687b90' } },
      handleScroll: { vertTouchDrag: false, mouseWheel: false },
      handleScale: { mouseWheel: false, pinch: true },
    });
    const priceFormat = { type: 'price' as const, precision: decimals, minMove: 10 ** -decimals };
    const series = candles
      ? c.addCandlestickSeries({
          upColor: green,
          downColor: red,
          wickDownColor: red,
          wickUpColor: green,
          borderVisible: false,
          priceFormat,
        })
      : c.addAreaSeries({
          lineColor: green,
          lineWidth: 2,
          topColor: 'rgba(33,221,174,.34)',
          bottomColor: 'rgba(33,221,174,.005)',
          priceLineColor: green,
          priceLineStyle: LineStyle.Dashed,
          crosshairMarkerRadius: 4,
          priceFormat,
        });
    const vol = c.addHistogramSeries({
      priceScaleId: 'volume',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const datum = (b: Kline) => ({ ...b, time: toUTC(b.time), value: b.close });
    const qty = (b: Kline) => ({
      time: toUTC(b.time),
      value: b.volume,
      color: b.close >= b.open ? '#1e675b' : '#713748',
    });
    series.setData(bars.map(datum));
    vol.setData(bars.map(qty));
    update.current = (bar) => {
      series.update(datum(bar));
      vol.update(qty(bar));
    };
    const visible = el.clientWidth < 520 ? 58 : 108;
    c.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - visible), to: bars.length + 3 });
    c.subscribeCrosshairMove((e) => {
      const t = tip.current;
      if (!t) return;
      const v = e.seriesData.get(series);
      if (!e.time || !v || !e.point || !('value' in v || 'close' in v)) {
        t.hidden = true;
        return;
      }
      t.hidden = false;
      t.style.left = e.point.x > el.clientWidth / 2 ? '12px' : 'auto';
      t.style.right = e.point.x > el.clientWidth / 2 ? 'auto' : '78px';
      t.textContent =
        fmtTime(Number(e.time)) +
        '  ·  ' +
        ('close' in v && candles
          ? 'O ' +
            fmtPrice(v.open) +
            '  H ' +
            fmtPrice(v.high) +
            '  L ' +
            fmtPrice(v.low) +
            '  C ' +
            fmtPrice(v.close)
          : fmtPrice('value' in v ? v.value : v.close));
    });
    return () => {
      update.current = undefined;
      c.remove();
    };
  }, [bars, candles, interval, decimals]);
  useEffect(() => {
    const fresh = last && tail.time + step[interval] > Date.now() / 1000;
    update.current?.(
      fresh && last
        ? { ...tail, close: last, high: Math.max(tail.high, last), low: Math.min(tail.low, last) }
        : tail,
    );
  }, [tail, last, bars, candles, interval]);
  return (
    <div className="desk-plot" dir="ltr">
      <div ref={host} />
      <div className="plot-tip" hidden ref={tip} />
    </div>
  );
}

export function SpotChart({ symbol, hourly }: { symbol: string; hourly: ReturnType<typeof useHistory> }) {
  const { lang, prices } = useCentralBrain();
  const en = lang === 'en',
    p = prices[symbol],
    base = symbol.slice(0, -4);
  const [interval, setIv] = useState<Interval>('1h');
  const [search, show] = useState(false);
  const [candles, setKind] = useState(false);
  const [large, expand] = useState(false);
  const [bar, setBar] = useState<{ iv: Interval; k: Kline }>();
  useLiveKline(symbol, interval, (k) => setBar({ iv: interval, k }));
  const query = usePolling(
    async () => (interval === '1h' ? null : { iv: interval, items: await api.klines(symbol, interval, 220) }),
    60_000,
    [symbol, interval],
  );
  const h = interval === '1h';
  const baseBars = h ? hourly.bars : query.data?.iv === interval ? query.data.items : null;
  const latest = useMemo(() => {
    if (!baseBars?.length) return null;
    const tail = baseBars[baseBars.length - 1];
    if (!bar || bar.iv !== interval || bar.k.time < tail.time || bar.k.time > tail.time + step[interval])
      return tail;
    return bar.k;
  }, [baseBars, bar, interval]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false);
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);

  const stale = latest && latest.time + step[interval] < Date.now() / 1000 - 60;
  const failed = h ? hourly.error : query.error;
  const labels = { '15m': '15 د', '1h': 'ساعة', '4h': '4 س', '1d': 'يوم' };
  return (
    <section className={'panel chart-panel' + (large ? ' expanded' : '')}>
      <div className="chart-meta">
        <div>
          <div className="desk-group">
            <button className="desk-pick" onClick={() => show(true)}>
              <CoinMark base={base} size={33} />
              <PairName base={base} />
              <ChevronDown size={16} />
            </button>
            <Favorite symbol={symbol} />
          </div>
          <div className="chart-price">
            <strong dir="ltr">{fmtPrice(p?.lastPrice)}</strong>
            <Delta value={p?.change24h} box />
          </div>
        </div>
        <div className="desk-market-stats">
          {[
            [en ? '24h high' : 'أعلى 24س', fmtPrice(p?.high24h)],
            [en ? '24h low' : 'أقل 24س', fmtPrice(p?.low24h)],
            [en ? '24h volume' : 'حجم 24س', fmtVolume(p?.quoteVolume)],
          ].map(([l, v]) => (
            <div key={l}>
              {l}
              <b dir="ltr">{v}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="chart-switches">
        <div className="desk-group">
          {INTERVALS.map((iv) => (
            <button key={iv} aria-pressed={interval === iv} onClick={() => setIv(iv)}>
              {en ? iv : labels[iv]}
            </button>
          ))}
        </div>
        <div className="desk-group">
          <button
            aria-pressed={!candles}
            onClick={() => setKind(false)}
            aria-label={en ? 'Line chart' : 'رسم خطي'}
          >
            <ChartSpline size={18} />
          </button>
          <button aria-pressed={candles} onClick={() => setKind(true)} aria-label={en ? 'Candles' : 'شموع'}>
            <CandlestickChart size={18} />
          </button>
          <button aria-label={en ? 'Expand' : 'تكبير الرسم'} onClick={() => expand((x) => !x)}>
            {large ? <Minimize2 size={17} /> : <Expand size={17} />}
          </button>
        </div>
      </div>
      {baseBars && latest ? (
        <Canvas
          bars={baseBars}
          tail={latest}
          last={usable(p) ? p.lastPrice : undefined}
          interval={interval}
          candles={candles}
        />
      ) : (
        <div className="desk-plot desk-empty">
          {failed ? (
            <button className="btn ghost" onClick={h ? hourly.refresh : query.refresh}>
              {en ? 'Chart unavailable · Retry' : 'تعذّر تحميل الشموع · إعادة المحاولة'}
            </button>
          ) : en ? (
            'Loading candles…'
          ) : (
            'جاري تحميل الشموع…'
          )}
        </div>
      )}
      <div className="desk-between chart-foot">
        {stale || (h && hourly.backup) || failed ? (
          <span className="late">
            {en ? 'Historical chart' : 'رسم محفوظ'} <bdi>{fmtTime(latest?.time)}</bdi>
          </span>
        ) : (
          <Fresh p={p} en={en} />
        )}
        <Link to={'/coin/' + symbol} className="desk-text-link">
          <SlidersHorizontal size={15} />
          {en ? 'Advanced chart' : 'الرسم المتقدم'}
        </Link>
      </div>
      {search && <SearchPairs close={() => show(false)} />}
    </section>
  );
}
