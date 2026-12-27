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
/** Dates are isolated so the Arabic paragraph direction cannot reorder them. */
export function Time({ ts, clock }: { ts?: number | null; clock?: boolean }) {
  if (!ts || !Number.isFinite(ts)) return <>—</>;
  const text = clock
    ? new Date(ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : time(ts);
  return (
    <bdi dir="ltr" className="ts">
      {text}
    </bdi>
  );
}
/** Indicator numbers: two decimals once they are large enough to matter. */
export const ind = (n?: number | null) => {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
};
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
/** Minutes since intelligence.json was generated, or null when it is missing. */
export function dataAge(s: Station) {
  const g = s.feed.research?.generated;
  if (!g) return null;
  return Math.max(0, Math.round((s.feed.clock / 1000 - g) / 60));
}
/**
 * The three things that decided the current verdict, with the numbers behind them.
 * Every value is read from the same objects the decision engine used.
 */
export function factors(s: Station): { name: string; value: string }[] {
  const d = s.decision,
    f = s.feed,
    r = f.research,
    model = r?.models.find((m) => m.horizon === 1440),
    cost = s.risk.fee + s.risk.slip,
    age = dataAge(s);
  const out: { name: string; value: string }[] = [];
  const add = (name: string, value: string) => {
    if (out.length < 3 && !out.some((x) => x.name === name)) out.push({ name, value });
  };
  if (d.reason === 'storage') add('التخزين', 'القراءة أو الحفظ فشل');
  if (d.reason === 'capital') add('السيولة', `${fmt(s.usdtValue.equity)} USDT`);
  if (d.reason === 'risk')
    add(
      'ضغط السوق',
      `BTC 24h ${fmt(f.ticks.BTCUSDT?.change_24h)}% · خوف ${fmt(r?.sources['Alternative.me']?.value)}`,
    );
  if (d.reason === 'cooldown') add('تهدئة', 'أقل من ٣٠ دقيقة من آخر صفقة');
  if (d.reason === 'stop' || d.reason === 'trim')
    add('حد المخاطرة', `وقف المركز ${s.risk.stop}% · تراجع ${pct(s.usdtValue.drawdown)}`);
  if (d.reason === 'held' || d.reason === 'entry' || d.reason === 'rotation')
    add('التوقع', `P(↑) ${pct(d.p)} · حركة ${pct(d.edge)}`);
  if (d.reason === 'other') add('دفتر العملة', 'القرار بيغطي دفتر USDT بس');
  if (d.reason === 'book') add('عمق الدفتر', 'فرق السعر أو الحجم مش كفاية');
  if (d.reason === 'model') add('بوابة الموديل', 'دقة الاتجاه تحت ٥٢٪ أو البير مش عادي');
  add('التكلفة', `عمولة ${s.risk.fee}% + انزلاق ${s.risk.slip}% = ${fmt(cost, 3)}%`);
  if (model)
    add(
      `الموديل اليومي v${model.version}`,
      `دقة ${pct(model.validation.accuracy)} / ٥٢٪ · Brier ${fmt(model.validation.brier, 4)} / 0.25 · n ${model.validation.n}`,
    );
  add(
    'حداثة الداتا',
    age == null ? 'مفيش ملف تحليل' : `${age} دقيقة · ${f.ready ? 'أسعار لايف' : 'مفيش بث'}`,
  );
  return out;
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
      localization: { locale: 'en-GB' },
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8fa5b6',
        fontFamily: 'Inter Variable, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: '#1e2b37' } },
      timeScale: {
        timeVisible: !['1d', '1w'].includes(period),
        borderVisible: false,
        // One consistent format on the axis: date and time together, never mixed.
        tickMarkFormatter: (t: unknown) => {
          const sec =
            typeof t === 'number' ? t : Number((t as { timestamp?: number })?.timestamp ?? NaN);
          if (!Number.isFinite(sec)) return '';
          const d = new Date(sec * 1000);
          // Short, unambiguous and narrow enough that no label is clipped at either edge.
          const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });
          return ['1d', '1w'].includes(period)
            ? day
            : day + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        },
      },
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
    // Leave a sliver of space before the first bar so the oldest time-axis label
    // is not cut off at the left edge ("ec 01:00" instead of "Dec 01:00").
    const range = area.timeScale().getVisibleLogicalRange();
    if (range) area.timeScale().setVisibleLogicalRange({ from: range.from - 2, to: range.to + 8 });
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
          {chart ? (
            <Time ts={2 * chart.bars[chart.bars.length - 1].time - chart.bars[chart.bars.length - 2].time} />
          ) : (
            '—'
          )}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView ↗
        </a>
      </div>
    </section>
  );
}
function Assistant({ s }: { s: Station }) {
  const { tr: t, decision: d, feed, lang, usdtValue: v } = s;
  const [question, setQuestion] = useState('');
  const [input, edit] = useState('');
  const cost = (s.risk.fee + s.risk.slip) / 100;
  const age = dataAge(s);
  const model = feed.research?.models.find((m) => m.horizon === 1440);
  const memory = feed.research?.memory;

  /** Every branch below reads the same objects the screens render. Nothing is invented. */
  function reply(q: string): string {
    const ask = q.toLowerCase();
    const has = (re: RegExp) => re.test(ask);
    const line = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join('\n');

    const coin = Object.values(feed.pairs).find(
      (p) => p.base.length >= 2 && new RegExp('\\b' + p.base + '\\b', 'i').test(q) && p.quote === 'USDT',
    );

    if (has(/مساعد|مساعدة|بتعرف|help|what can you/))
      return t(
        'أقدر أجاوب من بيانات التطبيق نفسها عن: ليه القرار ده، تكلفة التنفيذ، حالة الموديل، رادار الدقيقة، فلوسي والتراجع، آخر توقع، الأخبار، حداثة الداتا، وأي عملة بالاسم.',
        'I answer from the app’s own data about: why this decision, execution cost, model status, the minute radar, my money and drawdown, the last forecast, news, data freshness, and any coin by name.',
      );

    if (has(/تكلفة|عمولة|رسوم|انزلاق|cost|fee|slippage/))
      return line([
        t('التكلفة قبل أي تنفيذ: ', 'Cost before any execution: ') +
          `${s.risk.fee}% + ${s.risk.slip}% = ${fmt(cost * 100, 3)}%`,
        d.amount
          ? t('على مبلغ الصفقة ', 'On the proposed amount ') +
            `${fmt(d.amount)} USDT = ${fmt(d.amount * cost)} USDT`
          : t('على كل ١٠٠٠ USDT = ', 'On every 1000 USDT = ') + `${fmt(1000 * cost)} USDT`,
        t(
          'يعني السعر لازم يتحرك أكتر من كده عشان تتعادل. مفيش رسوم مخفية في التطبيق.',
          'The price must move more than that to break even. No hidden fees in the app.',
        ),
      ]);

    if (has(/موديل|دقة|دقه|accuracy|brier|model/))
      return model
        ? line([
            `${t('الموديل اليومي', 'Daily model')} v${model.version} · ${
              model.qualified ? t('اجتاز التحقق', 'validated') : t('مش مجتاز', 'not validated')
            }`,
            `${t('دقة الاتجاه', 'Direction accuracy')} ${pct(model.validation.accuracy)} · ${t(
              'الحد الأدنى للشراء',
              'buy floor',
            )} 52%`,
            `Brier ${fmt(model.validation.brier, 4)} (${t('الحد', 'limit')} 0.25) · ECE ${fmt(
              model.validation.ece,
              4,
            )} (0.06) · n ${model.validation.n} (250)`,
            memory
              ? t('دقة الاتجاه المسجّلة ', 'Recorded direction accuracy ') +
                `${pct(memory.stats.accuracy)} · n = ${memory.stats.n}`
              : '',
            t(
              'الموديل مش معتمد لحد ما يعدي الاختبارات دي.',
              'The model stays unapproved until it clears these checks.',
            ),
          ])
        : t('مفيش ملف تحليل محمّل دلوقتي.', 'No research file loaded right now.');

    if (has(/رادار|دقيقة|سريع|radar|minute/)) {
      const w = s.evaluation.failed ? undefined : s.quick.watch;
      return line([
        s.quick.fading
          ? `${s.quick.fading.symbol} · ${t('ضغط بيع متزايد', 'rising sell pressure')} · ${pct(
              s.quick.fading.drop,
            )}`
          : '',
        w
          ? `${w.symbol} · ${t('للمراقبة فقط', 'watch only')} · 5m ${pct(w.five)} · ${t('حجم', 'volume')} ${fmt(
              w.volume,
            )}× · ${t('تكلفة', 'cost')} ${pct(w.cost)}`
          : t('مفيش عملة عدّت فحص الدقيقة دلوقتي.', 'No pair clears the minute check right now.'),
        t(
          'الرادار ملاحظة مش قرار، والقرار الرئيسي فوق هو المرجع.',
          'The radar is an observation, not a decision. The main verdict above is the reference.',
        ),
      ]);
    }

    if (has(/خطر|مخاطر|تراجع|drawdown|risk/))
      return line([
        `${t('التراجع من أعلى قمة', 'Drawdown from peak')} ${pct(v.drawdown)} · ${t('حدك', 'your cap')} ${
          s.risk.drawdown
        }%`,
        `${t('حد خسارة المركز', 'Position stop')} ${s.risk.stop}% · ${t('حد المركز', 'exposure cap')} ${
          s.risk.limit
        }%`,
        `${t('خطر الصفقة', 'Trade risk')} ${s.risk.budget}% = ${fmt(
          (v.equity ?? 0) * (s.risk.budget / 100),
        )} USDT`,
      ]);

    if (has(/خبر|أخبار|news/)) {
      const risk = feed.research?.news.filter((n) => n.risk) ?? [];
      return risk.length
        ? `${risk.length} ${t('خبر بعلامة خطر. الأحدث: ', 'flagged item(s). Latest: ')}${risk[0].source} · ${
            risk[0].title ?? t('بدون عنوان', 'no title')
          }`
        : t('مفيش خبر بعلامة خطر في آخر تحديث.', 'No risk-flagged news in the latest update.');
    }

    if (has(/قديم|حداثة|آخر تحديث|fresh|stale|update/))
      return line([
        age == null
          ? t('مفيش ملف تحليل محمّل.', 'No research file loaded.')
          : `${t('ملف التحليل اتولد قبل', 'Research file generated')} ${fmt(age, 0)} ${t(
              'دقيقة',
              'minutes ago',
            )}`,
        feed.ready
          ? t('الأسعار لايف من Binance.', 'Prices are live from Binance.')
          : t('الأسعار مش لايف دلوقتي.', 'Prices are not live right now.'),
        age != null && age > 90
          ? t('الداتا قديمة — القرار متوقف لحد التحديث.', 'Data is stale — the verdict is paused until it refreshes.')
          : '',
      ]);

    if (has(/كسب|خسر|ربح|فلوس|محفظ|رصيد|سيول|pnl|balance|equity|profit/))
      return line([
        `${t('إجمالي المحفظة', 'Equity')} ${fmt(v.equity)} USDT`,
        `${t('سيولة', 'Cash')} ${fmt(s.wallet.books.USDT.cash)} · ${t('مراكز', 'holdings')} ${fmt(
          v.equity == null ? null : v.equity - s.wallet.books.USDT.cash,
        )}`,
        `${t('محقق', 'Realized')} ${fmt(s.wallet.books.USDT.realized)} · ${t('مفتوح تقديري', 'est. unrealized')} ${fmt(
          v.open,
        )} · ${t('الصافي', 'net')} ${fmt(v.total)}`,
        t(
          'نفس الأرقام دي في الرئيسية والمحفظة.',
          'These are the same numbers on the home page and the wallet.',
        ),
      ]);

    if (has(/توقع|صح|غلط|forecast|outcome/)) {
      const last = memory?.recent[0];
      return last
        ? line([
            `${t('آخر نتيجة', 'Last settled')} ${last.symbol} · ${hz(s, last.horizon)} · ${
              last.correct ? t('الاتجاه صح', 'direction right') : t('الاتجاه غلط', 'direction wrong')
            }`,
            `${t('توقع', 'forecast')} ${price(last.predicted)} · ${t('فعلي', 'actual')} ${price(last.actual)}`,
            memory
              ? `${t('اتقيّم', 'settled')} ${memory.stats.n} · ${t('صح', 'correct')} ${
                  memory.stats.correct
                } · ${t('دقة', 'accuracy')} ${pct(memory.stats.accuracy)}`
              : '',
          ])
        : t('لسه مفيش توقعات متقيّمة.', 'No settled forecasts yet.');
    }

    if (has(/غيرت|تغير|change|before/))
      return line([
        s.last
          ? `${t('قبل كده', 'Before')} ${action(s, s.last)} · ${why[s.last.reason][lang]}`
          : t('مفيش قرار سابق مسجّل.', 'No previous decision recorded.'),
        `${t('دلوقتي', 'Now')} ${action(s, d)} · ${why[d.reason][lang]}`,
      ]);

    if (coin) {
      const f = feed.research?.forecasts.find(
        (x) => x.symbol === coin.symbol && x.horizon === 1440 && x.due > feed.clock / 1000,
      );
      const tick = feed.ticks[coin.symbol];
      return line([
        `${coin.base}/USDT ${price(feed.prices[coin.symbol])} · 24h ${fmt(tick?.change_24h)}%`,
        f
          ? `${t('توقع يوم', '1d forecast')} ${price(f.price * (1 + f.estimate))} · ${t(
              'نطاق',
              'band',
            )} ${price(f.price * (1 + f.lo))}–${price(f.price * (1 + f.hi))} · P(↑) ${
              f.qualified ? pct(f.p) : '—'
            }`
          : t('مفيش توقع ساري للزوج ده.', 'No current forecast for this pair.'),
        d.symbol === coin.symbol ? t('ده الزوج بتاع القرار الحالي.', 'This is the pair in the current verdict.') : '',
      ]);
    }

    // Default and "why": the verdict plus the three factors that produced it.
    const top = factors(s);
    return line([
      `${action(s, d)} · ${why[d.reason][lang]}`,
      ...top.map((x) => `• ${x.name}: ${x.value}`),
      `${t('محفظتك', 'Your wallet')} ${fmt(v.equity)} USDT · ${t('داتا', 'data')} ${
        age == null ? '—' : fmt(age, 0) + ' ' + t('دقيقة', 'min')
      }`,
    ]);
  }

  const answer = question ? reply(question) : '';
  return (
    <section className="box assistant">
      <div className="line">
        <h3>
          <Bot /> {t('اسأل فيلو', 'Ask FELO')}
        </h3>
        <small>{t('إجابات من داتا التطبيق نفسها', 'Answers from the app’s own data')}</small>
      </div>
      <div className="chips">
        {[
          t('ليه القرار ده؟', 'Why this decision?'),
          t('التكلفة كام؟', 'What does it cost?'),
          t('حالة الموديل؟', 'Model status?'),
          t('فيه بديل سريع؟', 'Minute radar?'),
          t('أنا كسبت كام؟', 'My money?'),
          t('التراجع كام؟', 'Drawdown?'),
        ].map((q) => (
          <button key={q} className={question === q ? 'on' : ''} onClick={() => setQuestion(q)}>
            {q}
          </button>
        ))}
      </div>
      {question && (
        <div className="answer">
          <b>{question}</b>
          <p style={{ whiteSpace: 'pre-line' }}>{answer}</p>
        </div>
      )}
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          const q = input.trim();
          if (q) setQuestion(q);
          edit('');
        }}
      >
        <input
          maxLength={240}
          placeholder={t('اسأل عن قرارك أو التكلفة أو أي عملة…', 'Ask about the decision, costs or any coin…')}
          value={input}
          onChange={(e) => edit(e.target.value)}
        />
        <button aria-label={t('اسأل', 'Ask')}>
          <Send />
        </button>
      </form>
      <details>
        <summary>{t('إزاي بيجاوب؟', 'How does it answer?')}</summary>
        <p>
          {t(
            'كل إجابة بتتحسب من نفس ملف التحليل والأسعار والمحفظة اللي على الشاشة — مفيش نموذج خارجي ولا تخمين. لو سؤالك مش مفهوم بيرجع للقرار وأسبابه.',
            'Every answer is computed from the same research file, prices and wallet shown on screen — no external model and no guessing. An unrecognised question returns the verdict and its reasons.',
          )}
        </p>
      </details>
    </section>
  );
}

function MinuteCard({ s }: { s: Station }) {
  const { quick: q, tr: t, feed: f, evaluation: e } = s;
  const w = e.failed ? undefined : q.watch;
  const seconds = Math.max(
    0,
    Math.ceil((Math.floor((f.clock - 1700) / 60000) * 60000 + 61700 - f.clock) / 1000),
  );
  const text = {
    loading: t('بجمع شموع دقيقة مقفولة من Binance…', 'Collecting closed Binance minute bars…'),
    stale: t('متابعة الدقيقة متوقفة لحد ما توصل أسعار حديثة.', 'Paused until fresh data returns.'),
    risk: t('ضغط السوق مرتفع. مفيش متابعة دخول دلوقتي.', 'Market stress. Entry watch suspended.'),
    incomplete: t(
      'العينة ناقصة أو بيانات المحفظة محتاجة مراجعة.',
      'Insufficient histories or incomplete wallet.',
    ),
    checks: t(
      'فيه حركة، لكن السيولة أو ضغط الشراء أو فرق التكلفة مش كفاية.',
      'Movement detected but depth, price, buyer flow or switching costs failed.',
    ),
    no_move: t(
      'مفيش عملة جمعت صعود مبكر وحجم تداول أعلى وضغط شراء كفاية.',
      'No early move with confirming volume and buying pressure.',
    ),
    action: t('الأولوية للقرار الرئيسي. مفيش ترشيح تاني.', 'Only the main decision applies.'),
    watch: '',
  };
  return (
    <section className="box minute" data-pulse={q.reason}>
      <div className="line">
        <h3>
          <Activity />
          {t('رادار الدقيقة', 'Minute radar')}
        </h3>
        <span className="tiny">
          {!f.ready
            ? t('متوقف', 'Paused')
            : f.busy
              ? t('بيفحص دلوقتي…', 'Scanning…')
              : t('الفحص الجاي خلال ', 'Next scan in ') + seconds + t(' ث', 's')}
        </span>
      </div>
      {q.fading && (
        <p className="down">
          <b>{q.fading.symbol}</b> ·{' '}
          {t(
            'ضغط البيع زاد والسعر نزل من قمته الأخيرة بمقدار ',
            'Selling pressure. Pullback from recent high ',
          )}
          {pct(q.fading.drop)} · {t('صافي المركز التقريبي', 'Est. P&L')} {pct(q.fading.gain)}
        </p>
      )}
      {e.failed ? (
        <p>{t('تعذّر تسجيل نتيجة المتابعة.', 'Watch log unavailable.')}</p>
      ) : w ? (
        <>
          <div className="line">
            <button
              className="bare"
              onClick={() => {
                s.focusOn(w.symbol);
                s.interval('1m');
                location.hash = 'advanced';
              }}
            >
              <PairName symbol={w.symbol} s={s} />
              <b data-price={w.symbol} dir="ltr">
                {price(f.prices[w.symbol])}
              </b>
              <ArrowUpLeft size={16} />
            </button>
            <b className="gold">{t('للمراقبة فقط', 'Observation only')}</b>
          </div>
          <p>
            {t('السعر طلع ', 'Price rose ')}
            {pct(w.five)}
            {t(' في ٥ دقايق. حجم آخر ٣ دقايق ', ' in 5m. 3m volume ')}
            {fmt(w.volume)}× {t('المعتاد، والمشترين بدأوا ', ' normal. Buyer-initiated ')}
            {pct(w.buy)}
            {t(' من قيمة الصفقات.', ' of turnover.')}
          </p>
          <div className="stats">
            <Stat name={t('دقيقة', '1 min')} v={pct(w.one)} />
            <Stat name={t('٣ دقايق', '3 min')} v={pct(w.three)} />
            <Stat name={t('١٥ دقيقة', '15 min')} v={pct(w.fifteen)} />
            <Stat name={t('فرق السعر', 'Spread')} v={pct(w.spread)} />
            <Stat name={t('تكلفة تقديرية', 'Est. costs')} v={pct(w.cost)} />
          </div>
          {w.vs && (
            <p>
              {t('سبقت ', 'Outperformed ')}
              {w.vs} · {pct(w.relative)} {t('آخر ٥ دقايق قبل التكاليف.', 'over the last 5m before costs.')}
            </p>
          )}
          <small>
            {t(
              'دي حركة حصلت بالفعل. لو الشراء ضعف أو السعر جرى بسرعة هنشيلها. متغيّرش عملتك إلا لو القرار الرئيسي فوق اتغيّر.',
              'Past move. Dropped if buying fades or the price runs away. Follow the main decision above.',
            )}
          </small>
        </>
      ) : (
        <p>{text[q.reason]}</p>
      )}
      <div className="line tiny">
        <span>
          {t('سلاسل سليمة', 'Complete series')} {q.count} / {q.requested} · USDT
        </span>
        <span>
          {t('إغلاق الدقيقة', 'Bar close')} <Time ts={q.anchor / 1000} />
        </span>
      </div>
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
  const {account, value: v} = s;
  return (
    <>
      <div className="duo lead-grid">
        <section className={'box hero ' + tone}>
          <div className="line">
            <div className="tag">
              <ShieldCheck />
              {t('قرار واحد', 'One decision')} · SPOT
            </div>
            <small dir="ltr">{t('أفق يوم', '24h view')} · USDT</small>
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
          <details className="reasons" open={false}>
            <summary>{t('ليه القرار ده؟ أهم ٣ عوامل', 'Why this decision? Top 3 factors')}</summary>
            <div className="stats">
              {factors(s).map((x) => (
                <Stat key={x.name} name={x.name} v={<span dir="ltr">{x.value}</span>} />
              ))}
            </div>
          </details>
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
              <Stat
                name={t('السعر لازم يتحرك', 'Break-even move')}
                v={pct((s.risk.fee + s.risk.slip) / 100)}
              />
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
              {t('وقت القرار', 'Issued')} <Time ts={d.issued} clock />
            </span>
            <span>
              {d.status === 'BLOCKED'
                ? t('التوصية متوقفة', 'Blocked')
                : t('صالح حتى ', 'Valid until ') + '\u2066' + time(d.expires).slice(-8) + '\u2069'}
            </span>
          </div>
        </section>
        <MinuteCard s={s} />
        <Chart s={s} compact />
      </div>
      <div className="strip box">
        <Stat name={t('قيمة المحفظة', 'Equity')} v={fmt(v.equity) + ' ' + s.quote} />
        <Stat name={t('سيولة متاحة', 'Available cash')} v={fmt(account.cash)} />
        <Stat name={t('صافي الربح والخسارة', 'Net P&L')} tone={color(v.total)} v={fmt(v.total)} />
        <Stat name={t('تراجع من أعلى قمة', 'Drawdown from peak')} v={pct(v.drawdown)} />
        <Stat
          name={t('داتا التحليل', 'Research data')}
          v={<Time ts={f.research?.generated} />}
          tone={dataAge(s) != null && dataAge(s)! > 90 ? 'down' : ''}
        />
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
export function Market({ s }: { s: Station }) {
  const { tr: t, feed: f } = s;
  const [filter, search] = useState(''),
    [quote, setQ] = useState(''),
    [sort, order] = useState('volume'),
    [limit, more] = useState(40);
  const pairs = Object.values(f.pairs);
  const needle = filter.toUpperCase().replace('/', '').trim();
  // Exact pair or base first, then a base prefix, then anything containing the text.
  const rank = (r: { symbol: string; base: string }) =>
    !needle
      ? 0
      : r.symbol === needle || r.base === needle
        ? 0
        : r.base.startsWith(needle)
          ? 1
          : r.symbol.includes(needle)
            ? 2
            : -1;
  const pick = pairs
    .filter(
      (r) =>
        (!quote || r.quote === quote) &&
        rank(r) >= 0 &&
        (sort !== 'stars' || s.wallet.watch.includes(r.symbol)),
    )
    .sort((a, b) => rank(a) - rank(b));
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
                  location.hash = 'advanced';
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
