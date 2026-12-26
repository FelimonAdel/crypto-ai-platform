import { useState } from 'react';
import { Bell, BrainCircuit, Database, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { action, Chart, fmt, hz, pct, price, Stat, time } from './views';
import { type Station } from './store';
import { defaults, why } from './engine';
import { Bridge } from './wallet';
import { validateWallet } from './ledger';
import type { Stats } from './feed';
import replay from '../../../backend/scripts/spot_results.json';

export function Brain({ s }: { s: Station }) {
  const { feed: f, tr: t } = s,
    r = f.research,
    m = r?.memory;
  const [group, select] = useState('horizon');
  function metric(x?: Stats) {
    return (
      <div className="stats">
        <Stat name={t('اتجاه صحيح', 'Direction')} v={pct(x?.accuracy)} />
        <Stat name={t('متوسط الخطأ النسبي', 'Return MAE')} v={pct(x?.mae)} />
        <Stat name="RMSE" v={pct(x?.rmse)} />
        <Stat name="Brier ↓" v={fmt(x?.brier, 4)} />
        <Stat name="ECE ↓" v={pct(x?.ece)} />
        <Stat name="Precision" v={pct(x?.precision)} />
        <Stat name="Recall" v={pct(x?.recall)} />
      </div>
    );
  }
  return (
    <>
      <section className="box">
        <div className="line">
          <h3>
            <BrainCircuit />
            {t('توقعات اتسجّلت قبل النتيجة', 'Forward observations')}
          </h3>
          <small>{time(r?.generated)}</small>
        </div>
        <div className="stats">
          <Stat name={t('المسجّل', 'Recorded')} v={m?.total ?? '—'} />
          <Stat name={t('اتقيّم', 'Settled')} v={m?.stats.n ?? '—'} />
          <Stat name={t('لسه مستني', 'Pending')} v={m?.pending ?? '—'} />
          <Stat name={t('صح', 'Correct')} tone="up" v={m ? (m.stats.correct ?? 0) : '—'} />
          <Stat name={t('غلط', 'Wrong')} tone="down" v={m ? m.stats.n - (m.stats.correct ?? 0) : '—'} />
          <Stat name={t('فات موعده بلا إغلاق', 'Missing outcomes')} v={m?.overdue ?? '—'} />
        </div>
        {metric(m?.stats)}
        <p>
          {t(
            'دي دقة اتجاه الصعود مقابل عدم الصعود لكل الفترات مع بعض. العيّنات متداخلة ومش نسبة نجاح صفقة.',
            'Pooled up vs non-up accuracy across overlapping horizons. Not a trade win rate.',
          )}
        </p>
        {[1, 7, 30].map((n) => (
          <div key={n} className="line row">
            <span>
              {n} {t('يوم', 'days')}
            </span>
            <b dir="ltr">
              {pct(m?.windows[n]?.accuracy)} · n = {m?.windows[n]?.n ?? '—'}
            </b>
          </div>
        ))}
        {!!m?.stats.n && (
          <details>
            <summary>{t('تفصيل النتيجة', 'Breakdown')}</summary>
            <select value={group} onChange={(e) => select(e.target.value)}>
              {['horizon', 'symbol', 'version', 'regime'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {Object.entries(m.groups[group])
              .slice(-60)
              .map(([k, x]) => (
                <div key={k} className="row line">
                  <span>{group === 'horizon' ? hz(s, +k) : k}</span>
                  <b>
                    {pct(x.accuracy)} · n={x.n}
                  </b>
                </div>
              ))}
          </details>
        )}
      </section>
      <div className="duo">
        <section className="box">
          <h3>{t('آخر النتائج', 'Latest outcomes')}</h3>
          {!m?.recent.length && <p>{t('لسه مفيش نتيجة مؤكدة.', 'No confirmed outcomes yet.')}</p>}
          {m?.recent.slice(0, 8).map((a, i) => (
            <div className="row" key={i}>
              <div className="line">
                <b>
                  {a.symbol} · {hz(s, a.horizon)}
                </b>
                <span className={a.correct ? 'up' : 'down'}>
                  {a.up ? '↑' : '↓'} {a.correct ? t('صح', 'Correct') : t('غلط', 'Miss')}
                </span>
              </div>
              <small>
                {time(a.due)} · {t('توقع', 'Forecast')} {price(a.predicted)} · {t('فعلي', 'Actual')}{' '}
                {price(a.actual)}
              </small>
              {!a.correct && (
                <small>
                  {a.diagnosis === 'outside_band'
                    ? t('السعر خرج عن النطاق المتوقع.', 'Outside the estimated band.')
                    : a.diagnosis === 'drift'
                      ? t('خصائص السوق اختلفت عن التدريب.', 'Feature shift detected.')
                      : t('السبب مش واضح من البيانات.', 'No established cause.')}
                </small>
              )}
            </div>
          ))}
        </section>
        <section className="box">
          <h3>{t('تدريب ومقارنة', 'Training & selection')}</h3>
          <p>
            {t(
              'بنختبر انحدار لوجستي مع تكرار الصعود في نفس حالة السوق. التوقع السعري بانحدار Ridge. الوزن بييجي من فترة معايرة منفصلة.',
              'Logistic regression and regime rates blended on a calibration window. Ridge estimates the return.',
            )}
          </p>
          {r?.models.map((a) => (
            <details key={a.horizon}>
              <summary>
                {hz(s, a.horizon)} · v{a.version} ·{' '}
                {a.drift
                  ? t('تراجع الأداء', 'Forward drift')
                  : a.qualified
                    ? t('اجتاز التحقق', 'Validated')
                    : t('بحث فقط', 'Research only')}
              </summary>
              <small>
                Logistic {pct(a.weight)} · Regime {pct(1 - a.weight)} · n={a.validation.n}
              </small>
              {metric(a.validation)}
            </details>
          ))}
          <details>
            <summary>{t('سجل الإصدارات', 'Version log')}</summary>
            {m?.training.map((a) => (
              <div className="row" key={a.id}>
                <b>
                  #{a.id} · {hz(s, a.horizon)} · {a.reason}
                </b>
                <small>
                  {time(a.stamp)} · Brier {fmt(a.old?.brier, 4)} → {fmt(a.candidate?.brier, 4)} · LR{' '}
                  {pct(a.weight)}
                </small>
              </div>
            ))}
          </details>
        </section>
      </div>
      <section className="box">
        <h3>{t('اختبار تاريخي مستقل', 'Historical replay')}</h3>
        <p>
          {t(
            '٦ أزواج مختارة مسبقًا، ٣ فترات اختبار متتابعة. اتجاه ٢٤ ساعة على ٢١٩٠ حالة متداخلة. ما اتفتحش أي مركز بالنموذج في محاكاة ١٦ يوم.',
            'Six preset pairs, three forward folds. 2,190 overlapping daily observations. No model trades over 16 simulated days.',
          )}
        </p>
        {metric(replay.windows['1440'])}
        {Object.entries(replay.benchmark).map(([k, a]) => (
          <div className="row line" key={k}>
            <b>{k}</b>
            <span>
              {t('صافي', 'Net')} {pct(a.net)} · {t('تراجع', 'DD')} {pct(a.drawdown)}
            </span>
          </div>
        ))}
        <a
          target="_blank"
          rel="noreferrer"
          href="https://github.com/FelimonAdel/crypto-ai-platform/blob/main/backend/scripts/spot_results.json"
        >
          {t('كل الفترات والنتائج', 'Full results')} ↗
        </a>
      </section>
      <details className="box">
        <summary>{t('سجل قرارات الجهاز • تاريخي فقط', 'Device decisions • historical only')}</summary>
        {s.history.map((d) => (
          <div key={d.id} className="row">
            <b>{action(s, d)}</b> · {time(d.issued)}
            <small>
              {why[d.reason][s.lang]} · {d.id}
            </small>
          </div>
        ))}
      </details>
    </>
  );
}

export function Advanced({ s }: { s: Station }) {
  const { data: x, focus: sym, feed: f, tr: t } = s;
  const r = f.research,
    p = f.prices[sym],
    b = f.books[sym],
    tick = f.ticks[sym];
  const book = p && b && Math.abs(f.clock - b.time) < 27000 ? b : null;
  const i = x?.last,
    now = f.clock / 1000;
  const rows = r?.forecasts
    .filter((a) => a.symbol === sym && a.due > now && a.issued <= now)
    .sort((a, b) => a.horizon - b.horizon);
  return (
    <>
      <div className="duo">
        <Chart s={s} />
        <section className="box">
          <h3>
            {t('السيولة والصفقات الكبيرة', 'Depth & large prints')} · {sym}
          </h3>
          <div className="stats">
            <Stat name="Bid" v={price(book?.bid)} />
            <Stat name="Ask" v={price(book?.ask)} />
            <Stat name="Spread" v={pct(book?.spread)} />
            {r?.correlations?.hourly && now - r.correlations.anchor < 5400 && (
              <Stat
                name={t('ارتباط أسبوع مع ', '7d correlation vs ') + (sym === 'BTCUSDT' ? 'ETH' : 'BTC')}
                v={fmt(r.correlations.hourly[sym]?.[sym === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT'], 3)}
              />
            )}
            <Stat name={t('حجم الطلبات', 'Bid depth')} v={fmt(book?.bidSize)} />
            <Stat name={t('حجم العروض', 'Ask depth')} v={fmt(book?.askSize)} />
            <Stat name={t('اختلال الدفتر', 'Imbalance')} v={pct(book?.imbalance)} />
            <Stat name={t('فرق تدفق الصفقات', 'Trade delta')} v={pct(book?.flow)} />
            <Stat name={t('أكبر صفقة مجمعة', 'Largest print')} v={price(book?.largest)} />
            <Stat
              name={t('صفقات استثنائية', 'Outliers')}
              v={f.pairs[sym]?.quote === 'USDT' ? (book?.large ?? '—') : '—'}
            />
          </div>
          <p>
            {t(
              '٢٠ مستوى، وآخر ١٠٠ صفقة مجمعة خلال دقيقتين بحد أقصى. حجم الصفقة ما يثبتش هوية صاحبها أو نيّته.',
              '20 price levels. Up to 100 aggregate trades over two minutes. Size cannot identify owners or intent.',
            )}
          </p>
          {book?.shock && <p className="down">{t('السيولة قلت بشكل حاد.', 'Sudden loss of depth.')}</p>}
        </section>
      </div>
      <section className="box">
        <h3>
          {t('الشموع المقفولة', 'Closed candles')} · {s.period}
        </h3>
        <div className="stats">
          {Object.entries({
            RSI: i?.rsi,
            MACD: i?.macd,
            ATR: i?.atr,
            ADX: i?.adx,
            EMA20: i?.ema20,
            EMA50: i?.ema50,
            EMA200: i?.ema200,
            'BB high': i?.bb_upper,
            'BB low': i?.bb_lower,
            OBV: i?.obv,
            VWAP: x?.anchoredVwap.vwap,
            POC: x?.volumeProfile.poc,
            Support: x?.support[0],
            Resistance: x?.resistance[0],
            Trend: x?.trend,
            Ichimoku: x?.ichimoku.position,
            '24h high': p ? tick?.high_24h : null,
            '24h low': p ? tick?.low_24h : null,
          }).map(([k, v]) => (
            <Stat key={k} name={k} v={typeof v === 'string' ? v : price(v)} />
          ))}
        </div>
        {s.ar && (
          <small>
            {x?.patterns.map((p) => p.name).join(' · ')} {x?.trapGuard.flags.join(' • ')}
          </small>
        )}
      </section>
      <section className="box">
        <h3>
          {t('توقعات بحثية من إغلاق ثابت', 'Research from a fixed close')} · {sym}
        </h3>
        <p>
          {t(
            'النطاق مبني على أخطاء المعايرة. بنخفي الاحتمال لو التحقق ما نجحش. التوقعات دي ما بتصدرش قرارات منفصلة.',
            'Bands use calibration residuals. Probabilities hidden when validation fails. Research only.',
          )}
        </p>
        {!rows?.length && <p>{t('مفيش توقع ساري للزوج ده.', 'No current forecast for this pair.')}</p>}
        {rows?.map((a) => (
          <div key={a.id} className="row">
            <div className="line">
              <b>
                {hz(s, a.horizon)} · {price(a.price * (1 + a.estimate))}
              </b>
              <span dir="ltr">
                {price(a.price * (1 + a.lo))} – {price(a.price * (1 + a.hi))}
              </span>
            </div>
            <small dir="ltr">
              v{a.version} · {price(a.price)} · {time(a.anchor)} → {time(a.due)} · P(↑){' '}
              {a.qualified ? pct(a.p) : '—'}
            </small>
          </div>
        ))}
      </section>
      <section className="box">
        <h3>{t('أخبار وسياق', 'News & context')}</h3>
        {!r?.news.length && <p>{t('مفيش أخبار حديثة متحقّق من توقيتها.', 'No recent timestamped items.')}</p>}
        {r?.news
          .filter((n) => /^https:\/\/(cointelegraph\.com|www\.federalreserve\.gov)\//.test(n.link))
          .map((n, i) => (
            <div key={i} className="row">
              <a href={n.link} target="_blank" rel="noreferrer">
                {n.title ?? n.source + ' · ' + t('خبر غير مؤكد', 'Unverified report')} ↗
              </a>
              <small>
                {time(n.time)} {n.risk ? t('كلمات خطر محتملة', 'Risk keywords') : ''}
              </small>
            </div>
          ))}
      </section>
    </>
  );
}

export function Settings({ s }: { s: Station }) {
  const { tr: t, feed: f, risk } = s;
  const titles = {
    fee: t('عمولة لكل اتجاه', 'Fee per side'),
    slip: t('انزلاق لكل اتجاه', 'Slippage per side'),
    budget: t('خطر الصفقة', 'Trade risk'),
    limit: t('حد المركز', 'Exposure cap'),
    stop: t('حد خسارة المركز', 'Position loss'),
    drawdown: t('حد تراجع المحفظة', 'Drawdown cap'),
  };
  const exportData = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify({ wallet: s.wallet, risk: s.risk, recent: s.history })], {
        type: 'application/json',
      }),
    );
    link.download = 'FELO-private.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return (
    <>
      <section className="box">
        <h3>
          <SlidersHorizontal />
          {t('حدود المخاطرة', 'Risk limits')}
        </h3>
        <p>
          {t(
            'الأرقام نسب مئوية تقديرية. راجع عمولة حسابك بنفسك.',
            'Percentages are assumptions. Check your account fees.',
          )}
        </p>
        <form
          key={JSON.stringify(risk)}
          className="fields"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              s.changeRisk({
                ...defaults,
                ...Object.fromEntries(
                  [...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, Number(v)]),
                ),
              });
              s.say(t('اتحفظت الحدود', 'Limits saved'));
            } catch {
              s.say(t('القيم خارج الحدود', 'Out of bounds'));
            }
          }}
        >
          {Object.entries(titles).map(([k, v], i) => (
            <label key={k}>
              {v} %
              <input
                required
                type="number"
                step="any"
                name={k}
                defaultValue={risk[k as keyof typeof risk]}
                min={[0, 0, 0.05, 1, 1, 1][i]}
                max={[2, 3, 2, 100, 30, 50][i]}
              />
            </label>
          ))}
          <button className="primary">{t('حفظ الحدود', 'Apply limits')}</button>
          <button type="button" onClick={() => s.changeRisk(defaults)}>
            {t('الافتراضي', 'Defaults')}
          </button>
        </form>
      </section>
      <section className="box">
        <h3>
          <Bell />
          {t('التنبيهات', 'Notifications')}
        </h3>
        <p>
          {t(
            'تغيير القرار أثناء فتح التطبيق. ملخص التنبيه ممكن يظهر على شاشة القفل.',
            'Decision changes while the app runs. Alerts may appear on the lock screen.',
          )}
        </p>
        <button onClick={s.notifications}>
          {s.alerts ? t('إيقاف التنبيهات', 'Turn alerts off') : t('تفعيل الإشعارات', 'Enable notifications')}
        </button>
        <div className="line row">
          <b>
            Telegram · <span dir="ltr">@feloza_signals_bot</span>
            <small>
              {f.research?.telegram?.configured
                ? t('نبض كل ساعتين + تنبيهات الفرص والمخاطر (GitHub Secrets)', '2h heartbeat + opportunity/risk alerts (GitHub Secrets)')
                : t('غير مضبوط على السيرفر السحابي', 'Not configured in cloud runner')}
            </small>
          </b>
          <span className={f.research?.telegram?.configured ? 'up' : ''}>
            {f.research?.telegram?.configured ? t('متصل', 'Connected') : t('متوقف', 'Off')}
            <small>{time(f.research?.telegram?.sent_at ?? undefined)}</small>
          </span>
        </div>
        {s.notices.map((n, i) => (
          <p key={i}>{n}</p>
        ))}
      </section>
      <section className="box">
        <h3>
          <Database />
          {t('حالة المصادر', 'Source health')}
        </h3>
        <p>
          {t(
            'Binance هو مرجع السوق. المصادر المساعدة ممكن توقف الدخول عند الخطر. ما بتحددش سعر أو قرار شراء.',
            'Binance supplies prices. Context can block risk, never initiate a buy.',
          )}
        </p>
        {Object.entries({
          'Binance WS': f.ws,
          'Binance REST': f.rest,
          'Spot pairs': f.info,
          Clock: f.sync,
        }).map(([k, v]) => (
          <div key={k} className="line row">
            <b>{k}</b>
            <span>{v ? time(v / 1000) : '—'}</span>
          </div>
        ))}
        <p>
          Spot · {Object.keys(f.pairs).length} / {t('أسعار حديثة', 'Fresh prices')}{' '}
          {Object.keys(f.prices).length} · {t('مؤهلة للفرز', 'Liquid')} {f.universe.length} ·{' '}
          {t('عينة التدريب', 'Training pool')} {f.research?.universe.length ?? '—'}
        </p>
        {f.changes.length > 0 && (
          <p>
            {t('تغيرات قائمة التداول', 'Listing changes')} {f.changes.join(' · ')}
          </p>
        )}
        {Object.entries(f.research?.sources ?? {}).map(([k, v]) => (
          <div className="line row" key={k}>
            <b>
              {k}
              <small>{v.kind}</small>
            </b>
            <span>
              {v.error ?? v.value}
              {v.kind === 'supply' ? '% · 7d' : ''}
              <small>{time(v.time)}</small>
            </span>
          </div>
        ))}
        {f.research?.issues.map((v, i) => (
          <p key={i}>{v}</p>
        ))}
        <div className="line">
          <a
            href="https://github.com/FelimonAdel/crypto-ai-platform/blob/main/SOURCES.md"
            target="_blank"
            rel="noreferrer"
          >
            {t('سجل الوصول والتكلفة', 'Source access & costs')} ↗
          </a>
          <button onClick={f.retry}>{t('إعادة الاتصال', 'Reconnect')}</button>
        </div>
      </section>
      <Bridge s={s} />
      <section className="box">
        <h3>
          <ShieldCheck />
          {t('بيانات الجهاز', 'Device data')}
        </h3>
        <p>
          {t(
            'ملف النسخة فيه بيانات مالية خاصة، احفظه في مكان آمن. الاسترجاع بيستبدل دفتر المحفظة بس.',
            'The file contains private financial data. Restore replaces the manual wallet only.',
          )}
        </p>
        <button disabled={!!s.bridge || s.error} onClick={exportData}>
          {t('حفظ نسخة خاصة', 'Private backup')}
        </button>
        <label>
          {t('استعادة محفظة', 'Restore wallet')}
          <input
            type="file"
            accept=".json"
            disabled={!!s.bridge}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                if (file.size > 5e6) throw Error();
                const w = validateWallet(JSON.parse(await file.text()).wallet);
                if (confirm(t('استبدال دفتر المحفظة الحالي؟', 'Replace manual wallet?'))) s.update(w);
              } catch {
                s.say(t('تعذّر استرجاع الملف', 'Restore failed'));
              }
            }}
          />
        </label>
      </section>
    </>
  );
}
