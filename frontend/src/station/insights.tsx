import { useState } from 'react';
import { CalendarClock, Globe2, Radio, Landmark, ShieldCheck } from 'lucide-react';
import { fmt, pct, price, Time, color } from './views';
import type { Station } from './store';
import { eventShield, region, visibleForecast } from './guard';

const trusted = new Set([
  'www.bls.gov',
  'www.federalreserve.gov',
  'research.glassnode.com',
  'coinshares.com',
  'experts.bitwiseinvestments.com',
  'blog.ethereum.org',
  'www.ecb.europa.eu',
  'cointelegraph.com',
  'api.llama.fi',
  'api.frankfurter.dev',
  'fred.stlouisfed.org',
  'api.bls.gov',
  'api.alternative.me',
  'stablecoins.llama.fi',
  'blockstream.info',
]);
export function linkTo(link: string) {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && !u.username && !u.password && trusted.has(u.host) ? u.href : undefined;
  } catch {
    return undefined;
  }
}
export function MarketBrief({ s }: { s: Station }) {
  const { feed: f, tr: t, value: v, account: a } = s;
  const btc = f.ready ? f.ticks.BTCUSDT?.change_24h : undefined;
  const risk =
    v.equity == null || s.bridge?.incomplete
      ? t('غير محسوبة', 'Unknown')
      : v.rows.some((p) => (p.value ?? 0) > ((v.equity ?? 0) * s.risk.limit) / 100) ||
          (v.drawdown ?? 0) > s.risk.drawdown / 100
        ? t('تجاوز للحد', 'Above cap')
        : v.rows.length
          ? t('جوه الحدود', 'Within caps')
          : t('مفيش مراكز', 'No holdings');
  const next = f.research?.insights?.calendar.find((x) => x.end > f.clock / 1000);
  const event = eventShield(f);
  return (
    <section className="overview">
      <div className="summaryGrid">
        <a href="#portfolio" className="balanceHero">
          <small>
            {s.bridge ? 'Binance Spot' : t('دفتر يدوي', 'Manual') + ' · ' + (s.wallet.name || 'FELO')}
          </small>
          <strong dir="ltr">
            {v.equity === 0 && !a.log.length && !s.bridge ? '—' : fmt(v.equity)} <em>{s.quote}</em>
          </strong>
          <small>
            {v.equity === 0 && !a.log.length && !s.bridge
              ? t('أضف أول رصيد', 'Add first balance')
              : t('متاح', 'Free') + ' ' + (s.bridge?.incomplete ? '—' : fmt(a.cash))}
          </small>
        </a>
        <div>
          <small>{t('صافي النتيجة التقديري', 'Est. net P&L')}</small>
          <strong dir="ltr" className={color(v.total)}>
            {!v.equity && !a.log.length ? '—' : fmt(v.total)}
          </strong>
          <small>{t('بعد تكلفة الخروج', 'After exit costs')}</small>
        </div>
        <div>
          <small>{t('بيتكوين خلال يوم', 'Bitcoin · 24h')}</small>
          <strong dir="ltr" className={color(btc)}>
            {btc == null ? '—' : (btc > 0 ? '+' : '') + fmt(btc) + '%'}
          </strong>
          <small>
            {btc == null
              ? t('مستني السعر', 'Awaiting price')
              : btc <= -6
                ? t('ضغط بيع قوي', 'Heavy pressure')
                : btc > 1
                  ? t('صاعد', 'Rising')
                  : btc < -1
                    ? t('هابط', 'Falling')
                    : t('حركة محدودة', 'Narrow move')}
          </small>
        </div>
        <a href="#settings">
          <small>{t('مخاطر المحفظة', 'Portfolio risk')}</small>
          <strong className="riskLabel">{risk}</strong>
          <small>
            {t('حد المركز', 'Position cap')} {s.risk.limit}%
          </small>
        </a>
      </div>
      {!!v.rows.length && (
        <div className="holdList">
          {v.rows.map((p) => (
            <button
              key={p.symbol}
              onClick={() => {
                s.focusOn(p.symbol);
                location.hash = 'advanced';
              }}
            >
              <b>{p.symbol}</b>
              <span>
                {t('متوسط', 'Avg')} {price(p.avg)}
              </span>
              <span dir="ltr">{p.value != null && v.equity ? pct(p.value / v.equity) : '—'}</span>
              <b className={color(p.pnl)} dir="ltr">
                {fmt(p.pnl)}
              </b>
            </button>
          ))}
        </div>
      )}
      {next && (
        <a href="#advanced" className={'nextEvent ' + (event ? 'gold' : '')}>
          <CalendarClock />
          <span>
            {t('أقرب حدث', 'Next event')} · {next.name} {next.referenceAt && t('· محفوظ', '· Cached')}
          </span>
          <Time ts={next.start} />
        </a>
      )}
    </section>
  );
}
export function Countercase({ s }: { s: Station }) {
  const { feed: f, tr: t, decision: d } = s;
  const sym = d.symbol || s.focus;
  const pair = f.pairs[sym],
    book = f.books[sym],
    now = f.clock / 1000;
  const context = f.research?.insights;
  const research = f.research?.forecasts.find(
    (x) => x.symbol === sym && x.horizon === 1440 && visibleForecast(x, f),
  );
  const relevant = context?.council.filter((c) => c.topic === pair?.base && !c.archived);
  return (
    <div className="evidence">
      <strong dir="ltr">
        {sym} · {price(f.prices[sym])}
      </strong>
      <p>
        {t('سعر Binance', 'Binance quote')} · <Time ts={(f.ticks[sym]?.exchangeMs ?? 0) / 1000} /> ·{' '}
        {f.prices[sym] && book && f.clock - book.time < 27000
          ? t('فرق البيع والشراء ', 'Spread ') + pct(book.spread)
          : t('السيولة مش مؤكدة', 'Depth unconfirmed')}
      </p>
      <p>
        {t('حساب إيطاليا', 'Italy')} ·{' '}
        {region(pair) && s.confirmed[sym] > now
          ? t('أكدت إتاحة الزوج', 'You confirmed this pair')
          : t('مفيش تأكيد لإتاحة الزوج', 'No availability confirmation')}
      </p>
      <p>
        {research
          ? t('نطاق اليوم حسب النموذج', 'Daily model range') +
            ' ' +
            price(research.price * (1 + research.lo)) +
            ' – ' +
            price(research.price * (1 + research.hi))
          : t('مفيش توقع يومي معتمد وحديث للزوج.', 'No validated current daily forecast.')}
      </p>
      <p>
        {t('الخبراء', 'Research')} ·{' '}
        {relevant?.length
          ? relevant.map((r) => r.firm).join(' · ')
          : t('مفيش رأي مطابق متحقق منه', 'No verified matching view')}
        . {t('مفيش إجماع موثّق على أفق يوم.', 'No verified 24h consensus.')}
      </p>
      <strong>{t('إيه اللي ممكن يخلي التحليل ده يطلع غلط؟', 'What could invalidate this analysis?')}</strong>
      <p>
        {t(
          'الخبر ممكن يكون اتحسب في السعر، والسيولة ممكن تختفي وقت الخروج. حركة محفظة كبيرة لوحدها ما تثبتش شراء أو بيع.',
          'News may already be priced in. Depth can vanish. Large transfers do not reveal trading intent.',
        )}
      </p>
      <a href="#advanced">{t('راجع الأخبار والمصادر والتقويم', 'Review sources & calendar')} ↗</a>
    </div>
  );
}
export function Evidence({ s }: { s: Station }) {
  const { feed: f, tr: t, ar, focus } = s;
  const r = f.research,
    context = r?.insights,
    now = f.clock / 1000;
  const [tab, go] = useState(0);
  const tabs = [
    t('الخبراء', 'Experts'),
    t('التقويم', 'Calendar'),
    t('الأبحاث', 'Reports'),
    t('الشبكات', 'Networks'),
  ];
  const base = f.pairs[focus]?.base;
  const calendar = context?.calendar.filter((x) => x.end > now && linkTo(x.link)) ?? [];
  const opinions = context?.council.filter((c) => linkTo(c.link) && Date.parse(c.published) <= f.clock) ?? [];
  const reports = context?.reports.filter((x) => linkTo(x.link) && x.time <= now) ?? [];
  return (
    <section className="box research">
      <div className="line">
        <h3>
          <Globe2 />
          {t('الخبراء والأحداث', 'Research & events')}
        </h3>
        <Time ts={r?.generated} />
      </div>
      <div className="chips">
        {tabs.map((x, i) => (
          <button key={x} className={tab === i ? 'on' : ''} aria-pressed={tab === i} onClick={() => go(i)}>
            {x}
          </button>
        ))}
      </div>
      {(!r || now - r.generated > 5400) && (
        <p className="gold">
          {t('التحديث متأخر. البيانات دي للمراجعة بس.', 'Stale research. Reference only.')}
        </p>
      )}
      {tab === 0 && (
        <>
          <p>
            {t(
              'آراء موثّقة يدويًا. مفيش توقعات مستقلة كفاية لنفس الزوج والمدة عشان نقيس الدقة أو نستنتج إجماع.',
              'Manually sourced views. Too few independent calls for this pair and horizon to measure reliability or consensus.',
            )}
          </p>
          {opinions.map((c) => (
            <div className="row" key={c.link}>
              <div className="line">
                <a href={linkTo(c.link)} rel="noreferrer" target="_blank">
                  {c.author} ↗
                </a>
                <small>{c.published}</small>
              </div>
              <small>
                {c.firm} · {c.topic} · {c.period} {c.archived ? t('· أرشيف', '· Archived') : ''}
              </small>
              <p>{ar ? c.ar : c.en}</p>
            </div>
          ))}
          <small>
            {t(
              'المؤسسات دي بتبيع أبحاث أو منتجات استثمارية، وده مصدر محتمل للتحيز. الآراء مش تصويت على الشراء.',
              'Research and investment products can create conflicts of interest. These opinions have no vote on entries.',
            )}
          </small>
        </>
      )}
      {tab === 1 && (
        <>
          <p>
            {t(
              'مواعيد محلية على جهازك. بنوقف الدخول قبل الحدث بساعتين ولحد نهاية فترة الحذر. اجتماع الفيدرالي بتواريخ الأيام الأمريكية فقط.',
              'Local release times. Entries pause two hours before events through the caution window. FOMC spans full US meeting days.',
            )}
          </p>
          {calendar.some((x) => x.referenceAt) && (
            <p className="gold">
              {t(
                'في مواعيد محفوظة من آخر تحقق. التحديث فشل، فالدخول متوقف. راجع موقع الناشر قبل الاعتماد عليها.',
                'Some dates are archived. Refresh failed and entries are blocked. Check the original source.',
              )}
            </p>
          )}
          {!calendar.length && <p>{t('مفيش مواعيد مؤكدة متاحة', 'No verified dates available')}</p>}
          {calendar.map((x) => (
            <div className="line row" key={x.name + x.start}>
              <a target="_blank" rel="noreferrer" href={linkTo(x.link)}>
                {x.name} ↗
                {!!x.referenceAt && (
                  <small className="gold">
                    {t('آخر تحقق', 'Last verified')} ·{' '}
                    {new Date(x.referenceAt * 1000).toISOString().slice(0, 10)}
                  </small>
                )}
              </a>
              <span>
                {x.dateOnly ? (
                  new Date(x.start * 1000).toLocaleDateString('en-GB', { timeZone: 'America/New_York' }) +
                  ' – ' +
                  new Date((x.end - 1) * 1000).toLocaleDateString('en-GB', { timeZone: 'America/New_York' })
                ) : (
                  <Time ts={x.start} />
                )}
              </span>
            </div>
          ))}
        </>
      )}
      {tab === 2 && (
        <>
          <p>
            {t(
              'روابط من الناشرين مباشرة. التصنيف المبدئي مبني على العنوان، وتأثير الخبر على السعر غير محسوم.',
              'Direct publisher links. Headline tags are provisional. Price impact is unknown.',
            )}
          </p>
          {!reports.length && <p>{t('المصادر غير متاحة', 'Feeds unavailable')}</p>}
          {reports.map((x) => (
            <div className="row line" key={x.link}>
              <a target="_blank" rel="noreferrer" href={linkTo(x.link)}>
                {x.source} ↗
                <small>
                  {x.topic} · {x.flag}
                </small>
                {x.tone && x.toneAt && now - x.toneAt < 86400 && (
                  <small>
                    FinBERT · {t('نبرة العنوان بس', 'Headline tone only')} ·{' '}
                    {ar ? { positive: 'إيجابية', negative: 'سلبية', neutral: 'محايدة' }[x.tone] : x.tone}
                  </small>
                )}
              </a>
              <Time ts={x.time} />
            </div>
          ))}
        </>
      )}
      {tab === 3 && (
        <>
          <p>
            {t(
              'قيمة الأصول المقفولة في بروتوكولات الشبكة بالدولار وقت الفحص. الرقم ما يحددش سعر دخول العملة ولا إيرادات المشروع.',
              'USD value locked in network protocols at retrieval. TVL measures neither project revenue nor token fair value.',
            )}
          </p>
          <a target="_blank" rel="noreferrer" href="https://defillama.com/chains">
            DefiLlama ↗ · <Time ts={r?.sources['DefiLlama chains']?.checked} />
          </a>
          {!context?.chains?.[base] && (
            <p>
              {focus} · {t('مفيش ربط موثّق للشبكة دي', 'No verified network mapping')}
            </p>
          )}
          {Object.entries(context?.chains ?? {}).map(([k, v]) => (
            <div key={k} className={'line row ' + (k === base ? 'up' : '')}>
              <b>{k}</b>
              <span dir="ltr">$ {fmt(v, 0)}</span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
export function Radar({ s }: { s: Station }) {
  const { tr: t, feed: f } = s;
  const [horizon, choose] = useState(1440);
  const now = f.clock / 1000;
  const rows = f.universe.slice(0, 20);
  return (
    <details className="box" open={s.pro}>
      <summary>
        <Radio /> {t('رادار الفرص', 'Opportunity radar')} · {s.quote}
      </summary>
      <p>
        {t(
          'فحص السيولة أولًا. المدة دي للبحث بس والقرار الشخصي لسه على يوم.',
          'Screened by liquidity. Research horizon only. Personal decisions use 24 hours.',
        )}
      </p>
      <div className="chips">
        {[
          [15, '15m'],
          [60, '1h'],
          [240, '4h'],
          [1440, '1d'],
          [4320, '3d'],
          [7200, '5d'],
          [10080, '7d'],
          [43200, '30d'],
        ].map(([n, k]) => (
          <button key={n} className={horizon === n ? 'on' : ''} onClick={() => choose(+n)}>
            {k}
          </button>
        ))}
      </div>
      {!rows.length && <p>{t('لا توجد بيانات كافية', 'Insufficient data')}</p>}
      {rows.map((x) => {
        const a = f.research?.forecasts.find((y) => y.symbol === x.symbol && y.horizon === horizon);
        const valid = a && visibleForecast(a, f);
        const note = !region(x)
          ? t('متابعة عامة', 'Public only')
          : !a
            ? t('بيانات ناقصة', 'Missing data')
            : a.due <= now
              ? t('منتهي', 'Expired')
              : !valid
                ? t('غير معتمد', 'Unvalidated')
                : !(s.confirmed[x.symbol] > now)
                  ? t('الإتاحة غير مؤكدة', 'Unconfirmed')
                  : s.decision.symbol === x.symbol &&
                      ['BUY', 'SWITCH'].includes(s.decision.action) &&
                      horizon === 1440
                    ? t('للدراسة', 'Review')
                    : t('مراقبة فقط', 'Observe only');
        return (
          <button
            className="watch"
            key={x.symbol}
            onClick={() => {
              s.focusOn(x.symbol);
              location.hash = 'advanced';
            }}
          >
            <b>{x.symbol}</b>
            <span dir="ltr">
              {valid ? price(a.price * (1 + a.lo)) + ' – ' + price(a.price * (1 + a.hi)) : '—'}
            </span>
            <small>{note}</small>
          </button>
        );
      })}
    </details>
  );
}
export function Health({ s }: { s: Station }) {
  const { tr: t, feed: f } = s;
  return (
    <section className="box">
      <h3>
        <Landmark />
        {t('حالة التشغيل', 'System health')}
      </h3>
      <div className="line row">
        <span>{t('حساب Binance', 'Binance account')}</span>
        <b>{s.connection.status}</b>
      </div>
      <div className="line row">
        <span>{t('آخر مزامنة', 'Last sync')}</span>
        <Time ts={s.connection.snapshot?.synced_at} />
      </div>
      <div className="line row">
        <span>{t('تخزين الدفتر', 'Ledger storage')}</span>
        <b>{s.error ? t('فشل', 'Failed') : s.saving ? t('جاري الحفظ', 'Saving') : 'IndexedDB · AES-GCM'}</b>
      </div>
      <div className="line row">
        <span>{t('التحليل العام', 'Research snapshot')}</span>
        <Time ts={f.research?.generated} />
      </div>
      <p>
        <ShieldCheck />{' '}
        {t(
          'المتابعة الشخصية شغالة مع الصفحة المفتوحة بس. الفحص العام على GitHub مجدول وممكن يتأخر.',
          'Personal monitoring needs an active page. Scheduled public checks can be delayed.',
        )}
      </p>
    </section>
  );
}
