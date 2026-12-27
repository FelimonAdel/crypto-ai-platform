import { useState } from 'react';
import Decimal from 'decimal.js';
import { Calculator, LockKeyhole, ShieldCheck } from 'lucide-react';
import type { Station } from './store';
import { localOnly } from './privateSync';
import { csv, fromCSV, switchLedger } from './ledger';
import { previousWallet } from './vault';
import { fmt, price, pct, Stat, Time } from './views';
import { simulate, fx, region } from './guard';

function download(text: string, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}
export function Ledgers({ s }: { s: Station }) {
  const { tr: t, wallet: w, quote: q, account: a, value: v } = s;
  const [name, edit] = useState('');
  function choose(n: string, create = false) {
    try {
      const next = switchLedger(w, n, create);
      s.update(next);
      s.setQuote(
        Object.keys(next.books).find((k) => next.books[k].cash || next.books[k].positions.length) ?? 'USDC',
      );
      edit('');
    } catch {
      s.say(t('راجع اسم المحفظة أو حالة الحفظ.', 'Check wallet name or storage.'));
    }
  }
  const converted = fx(s.feed, q, v.equity);
  return (
    <>
      {!s.bridge && (
        <section className="box compact">
          <div className="line">
            <h3>
              <LockKeyhole />
              {t('محفظة يدوية', 'Manual wallet')}
            </h3>
            <select aria-label="Wallet" value={w.name ?? 'FELO'} onChange={(e) => choose(e.target.value)}>
              {[w.name ?? 'FELO', ...(w.others ?? []).map((x) => x.name)].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
          <details>
            <summary>{t('محفظة جديدة واستيراد وتصدير', 'Create wallet, import & export')}</summary>
            <form
              className="fields"
              onSubmit={(e) => {
                e.preventDefault();
                choose(name.trim(), true);
              }}
            >
              <label>
                {t('اسم المحفظة', 'Wallet name')}
                <input maxLength={40} required value={name} onChange={(e) => edit(e.target.value)} />
              </label>
              <button>{t('إنشاء محفظة', 'Create wallet')}</button>
            </form>
            <p>
              {t(
                'الملف فيه عمليات الدفتر الحالي بس. الرصيد المرحّل مش عملية. احفظ نسخة JSON كاملة قبل النقل. ملف CSV خاص ومش مشفّر.',
                'CSV contains ledger rows only, excluding opening balances. Use JSON for full backups. Keep exports private, they are unencrypted.',
              )}
            </p>
            <code dir="ltr">time,kind,symbol,qty,price,fee,quote</code>
            <div className="fields">
              <button disabled={!a.log.length} onClick={() => download(csv(a, q), 'FELO-' + q + '.csv')}>
                {t('تصدير العمليات', 'Export transactions')} CSV
              </button>
              <label>
                {t('استيراد في دفتر فاضي فقط', 'Import into empty ledger only')} · {q}
                <input
                  type="file"
                  accept=".csv"
                  disabled={
                    !!(a.log.length || a.opening || a.positions.length || a.cash || a.funded || a.realized)
                  }
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      if (file.size > 2e6) throw Error();
                      const b = fromCSV(await file.text(), q);
                      if (confirm(t('عدد العمليات اللي هتتضاف', 'Rows to import') + ' · ' + b.log.length))
                        s.commit(b);
                    } catch {
                      s.say(
                        t(
                          'الاستيراد اترفض. راجع العملة والتكرار وترتيب العمليات.',
                          'Import rejected. Check quote, duplicates and chronology.',
                        ),
                      );
                    }
                  }}
                />
              </label>
            </div>
            <button
              onClick={async () => {
                try {
                  const old = await previousWallet();
                  if (!old) throw Error();
                  if (confirm(t('ترجع لآخر نسخة محفوظة قبل التغيير؟', 'Restore previous local version?')))
                    s.update(old);
                } catch {
                  s.say(t('مفيش نسخة سليمة متاحة', 'No available backup'));
                }
              }}
            >
              {t('استرجاع آخر نسخة تلقائية', 'Restore previous version')}
            </button>
          </details>
        </section>
      )}
      {!s.bridge && (
        <details className="box">
          <summary>
            {t('تغيّر فلوسي والرسوم', 'Balance changes & fees')} · {q}
          </summary>
          <p>
            {t(
              'التغيّر من أول رصد محفوظ في اليوم المحدد بتوقيت UTC، بعد استبعاد الإيداع والسحب. لو الموقع ما اتفتحش في اليوم ده هتشوف شرطة. تعديل السجل بيبدأ سلسلة جديدة.',
              'Since the first saved observation of the indicated UTC day, excluding funding. Missing days stay blank. Editing a past entry restarts the series.',
            )}
          </p>
          <div className="stats">
            {s.periods.map((p) => (
              <Stat
                key={p.days}
                name={
                  p.days === 0
                    ? t('النهارده', 'Today')
                    : p.days === 7
                      ? t('من أسبوع', '7 days ago')
                      : t('من ٣٠ يوم', '30 days ago')
                }
                v={fmt(p.change)}
              />
            ))}
            <Stat
              name={t('رسوم مسجّلة', 'Recorded fees')}
              v={fmt(a.log.reduce((n, x) => n.plus(x.fee), new Decimal(0)).toNumber(), 6)}
            />
          </div>
          {(a.marks ?? [])
            .slice(-31)
            .reverse()
            .map((m) => (
              <div key={m.time} className="line row">
                <Time ts={m.time} />
                <b dir="ltr">
                  {fmt(m.equity)} {q}
                </b>
              </div>
            ))}
        </details>
      )}
      <section className="box compact">
        <h3>{t('قيمة الدفتر بعملات تانية', 'Indicative ledger value')}</h3>
        <div className="stats">
          {['EUR', 'USD', 'EGP', 'USDT'].map((k) => (
            <Stat key={k} name={k} v={fmt((converted as Record<string, number>)[k])} />
          ))}
        </div>
        <small>
          {t(
            'تقدير بسعر Binance المباشر. الدولار من المركزي الأوروبي والجنيه من Frankfurter عبر اليورو.',
            'Spot conversion via EUR, with ECB USD and Frankfurter EGP rates.',
          )}{' '}
          · ECB <Time ts={s.feed.research?.sources.ECB?.time} /> · EGP{' '}
          <Time ts={s.feed.research?.sources.Frankfurter?.time} />
        </small>
      </section>
    </>
  );
}

export function Bridge({ s }: { s: Station }) {
  const { tr: t, connection: c } = s;
  const errors = {
    idle: t('مفصول', 'Disconnected'),
    pairing: t('براجع الصلاحيات…', 'Checking permissions…'),
    synced: t('متصل للقراءة فقط', 'Connected read-only'),
    delayed: t('المزامنة متأخرة. القرار موقوف.', 'Sync delayed. Decisions paused.'),
    denied: t(
      'المفتاح مرفوض. استخدم Enable Reading فقط وابدأ جلسة جديدة.',
      'Permission check failed. Use reading only and restart.',
    ),
    relink: t(
      'راجع الرمز أو ابدأ جلسة جديدة من الكمبيوتر.',
      'Check the code or restart the local companion.',
    ),
    closeFailed: t(
      'اتمسحت الشاشة لكن الفصل مش مؤكد. اقفل برنامج الربط على الكمبيوتر.',
      'View cleared. Stop the companion to confirm disconnect.',
    ),
  };
  return (
    <section className="box" id="link-binance">
      <h3>
        <ShieldCheck />
        {t('ربط حساب Binance', 'Connect Binance Account')}
      </h3>
      <p>
        {t(
          'اتصال قراءة بس من نفس الكمبيوتر. اكتب مفاتيح Binance جوه برنامج الربط المحلي فقط. ما تكتبهاش هنا أو في الشات.',
          'Read-only on the same computer. Only enter Binance keys at the local terminal. Keep them out of the web page and chat.',
        )}
      </p>
      {!localOnly() ? (
        <p>
          {t(
            'النسخة العامة ما بتستقبلش مفاتيح أو أرصدة Binance.',
            'Binance sync is available on the private HTTPS edition only.',
          )}
        </p>
      ) : (
        <>
          <b role="status">{errors[c.status]}</b>
          {c.active ? (
            <button onClick={() => void c.disconnect()}>
              {t('افصل وامسح الجلسة', 'Disconnect & clear')}
            </button>
          ) : (
            <form
              className="fields"
              onSubmit={(e) => {
                e.preventDefault();
                const code = String(new FormData(e.currentTarget).get('code'));
                e.currentTarget.reset();
                void c.connect(code);
              }}
            >
              <label>
                {t('رمز ربط FELO من الكمبيوتر', 'Local FELO pairing code')}
                <input required type="password" autoComplete="off" name="code" pattern="[A-Za-z0-9_\-]{32}" />
              </label>
              <button disabled={c.status === 'pairing'}>{t('ربط القراءة', 'Connect')}</button>
            </form>
          )}
        </>
      )}
      <a
        target="_blank"
        rel="noreferrer"
        href="https://github.com/FelimonAdel/crypto-ai-platform/blob/main/API_SETUP.md"
      >
        {t('خطوات الربط الآمن', 'Secure setup guide')} ↗
      </a>
    </section>
  );
}
export function PrivateRows({ s }: { s: Station }) {
  const { tr: t, connection: c } = s;
  const snap = c.snapshot;
  if (!s.bridge) return null;
  if (!snap || s.bridge.incomplete) return <Bridge s={s} />;
  return (
    <section className="box">
      <h3>Binance Spot · {snap.streaming ? 'User Data Stream + REST' : 'REST'}</h3>
      <small>
        <Time ts={snap.synced_at} /> ·{' '}
        {snap.permissions.ip_restrict ? 'IP ✓' : t('تقييد IP مش مفعّل', 'IP restriction off')}
      </small>
      <p>
        {t(
          'التكلفة من آخر ألف تنفيذ لأزواج USDC بس، لأول ٢٠ رصيد. لو فيه اختلاف، دخّل إجمالي التكلفة مؤقتًا. أي تعديل هنا للعرض بس.',
          'Basis uses up to 1,000 USDC fills per asset for the first 20 balances. Optional corrections last only for this snapshot revision.',
        )}
      </p>
      {snap.balances.map((b) => (
        <div key={b.asset} className="row">
          <div className="line">
            <b>{b.asset}</b>
            <span>
              {t('متاح', 'Free')} {b.free} · {t('محجوز', 'Locked')} {b.locked}
            </span>
          </div>
          {b.asset !== 'USDC' && !b.basis?.cost_basis_known && (
            <label>
              {t('إجمالي التكلفة يدوي', 'Manual total basis')} · USDC
              <input
                min="0"
                step="any"
                type="number"
                value={c.overrides[b.asset + 'USDC'] || ''}
                onChange={(e) => c.override(b.asset + 'USDC', +e.target.value)}
              />
            </label>
          )}
          {b.basis?.realized && (
            <small>
              {t('المحقق في العينة', 'Realized in sample')} {b.basis.realized} USDC
            </small>
          )}
        </div>
      ))}
      {Object.entries({ orders: snap.orders, trades: snap.trades, ...snap.extra }).map(([key, v]) =>
        key === 'checked' ? null : (
          <details key={key}>
            <summary>
              {key} {key === 'wallets' ? '· BTC' : ''} · {Array.isArray(v) ? v.length : '—'}
            </summary>
            {Array.isArray(v)
              ? v.slice(0, 100).map((r, i) => (
                  <div className="row" dir="ltr" key={i}>
                    {Object.entries(r)
                      .map(([field, x]) => field + ' ' + String(x))
                      .join(' · ')}
                  </div>
                ))
              : t('غير متاح', 'Unavailable')}
          </details>
        ),
      )}
      <small>
        {t(
          'تفاصيل إضافية منفصلة عن إجمالي Spot. آخر ١٠٠ سطر لكل قسم للعرض.',
          'Other wallet balances excluded from Spot. Showing up to 100 rows per group.',
        )}
      </small>
    </section>
  );
}

export function Controls({ s }: { s: Station }) {
  const { tr: t, feed: f } = s;
  const [pair, pick] = useState('');
  return (
    <section className="box">
      <div className="line">
        <h3>
          <ShieldCheck />
          {t('حماية رأس المال', 'Capital protection')}
        </h3>
        <button
          aria-pressed={s.protection}
          className={s.protection ? 'on' : ''}
          onClick={() => s.protect(!s.protection)}
        >
          {s.protection ? t('مفعّلة', 'On') : t('متوقفة', 'Off')}
        </button>
      </div>
      <p>
        {t('الحدود الفعلية للصفقة الواحدة', 'Effective cap per trade')} · {s.risk.budget}%{' '}
        {t('مخاطرة', 'risk')} · {s.risk.limit}% {t('حجم مركز', 'position')} · {s.risk.drawdown}%{' '}
        {t('تراجع', 'drawdown')}
      </p>
      <label>
        {t('حد خسارة الدفتر اليدوي من أول رصد النهارده', 'Daily loss threshold from first saved observation')}{' '}
        %
        <select value={s.dailyLimit} onChange={(e) => s.setDaily(+e.target.value)}>
          {[0.5, 1, 1.5, 2, 3, 5].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <p>
        {t(
          'حماية رأس المال بترجع تشتغل عند الفتح. القياس من أول رصد محفوظ كل يوم بتوقيت UTC للدفتر اليدوي. مفيش قياس يومي موثوق لحساب Binance هنا.',
          'Protection resets on. Daily sampling starts at the first saved manual observation each UTC day. No reliable daily limit on the Binance session.',
        )}
      </p>
      <h3>{t('الأزواج المتاحة لحسابك في إيطاليا', 'Available pairs in your Italian account')}</h3>
      <p>
        {t(
          'اتأكد بنفسك إن الزوج متاح للشراء والبيع في Binance Spot قبل ما تضيفه. القائمة العامة مش دليل على أهلية حسابك. التأكيد للجلسة دي فقط وبحد أقصى ٢٤ ساعة.',
          'Check both buy and sell availability in Binance Spot first. Public listings cannot verify eligibility. Confirmation lasts up to 24h in this session.',
        )}
      </p>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!f.ready || !region(f.pairs[pair]) || f.pairs[pair].quote !== s.quote)
            return s.say(t('اختار زوج مؤهل من عملة الدفتر', 'Choose an eligible pair in this ledger'));
          s.approve({ ...s.confirmed, [pair]: f.clock / 1000 + 86400 });
          pick('');
        }}
      >
        <label>
          {t('الزوج', 'Pair')} · {s.quote}
          <input
            autoComplete="off"
            list="available"
            required
            value={pair}
            onChange={(e) => pick(e.target.value.toUpperCase())}
          />
        </label>
        <datalist id="available">
          {Object.values(f.pairs)
            .filter((x) => region(x) && x.quote === s.quote)
            .map((x) => (
              <option key={x.symbol}>{x.symbol}</option>
            ))}
        </datalist>
        <button disabled={!f.ready || !['EUR', 'USDC'].includes(s.quote)}>
          {t('اتأكدت من إتاحته', 'I verified availability')}
        </button>
      </form>
      {Object.entries(s.confirmed)
        .filter(([, v]) => v > f.clock / 1000)
        .map(([k]) => (
          <button key={k} onClick={() => s.approve({ ...s.confirmed, [k]: 0 })}>
            {k} ×
          </button>
        ))}
      <a
        rel="noreferrer"
        target="_blank"
        href="https://www.binance.com/en/support/announcement/detail/bcaa1f68d6a6450099056ff694ad6c46"
      >
        {t('قيود أزواج المنطقة الأوروبية', 'EEA restrictions')} ↗
      </a>
    </section>
  );
}

export function Simulator({ s }: { s: Station }) {
  const { tr: t, value: v, account: a, risk: r } = s;
  const [values, set] = useState(['', '', String(r.stop), '10']);
  const z = simulate(
    Math.min(a.cash, values[0] === '' ? a.cash : +values[0]),
    v.equity ?? 0,
    +values[1],
    +values[2],
    +values[3],
    r,
  );
  const fields = [
    t('أقصى مبلغ', 'Spend cap'),
    t('سعر الدخول', 'Entry'),
    t('مسافة الوقف %', 'Stop distance %'),
    t('ارتفاع مفترض %', 'Hypothetical gain %'),
  ];
  return (
    <details className="box">
      <summary>
        <Calculator /> {t('جرّب صفقة قبل ما تقرر', 'Simulate a trade')} · {s.quote}
      </summary>
      <p>
        {t(
          'محاكاة تعليمية بتخصم تكاليف الناحيتين. التنفيذ الفعلي ممكن يختلف خصوصًا عند الوقف.',
          'Illustrative two-sided costs. Stop fills may differ.',
        )}
      </p>
      <div className="fields">
        {fields.map((name, i) => (
          <label key={name}>
            {name}
            <input
              type="number"
              min="0"
              step="any"
              value={values[i]}
              placeholder={i === 0 ? fmt(a.cash) : '—'}
              onChange={(e) => set(values.map((x, j) => (i === j ? e.target.value : x)))}
            />
          </label>
        ))}
      </div>
      {z ? (
        <div className="stats">
          <Stat name={t('المبلغ', 'Notional')} v={fmt(z.amount)} />
          <Stat name={t('الكمية', 'Units')} v={price(z.qty)} />
          <Stat name={t('سعر التعادل', 'Break-even')} v={price(z.even)} />
          <Stat name={t('خسارة عند الوقف', 'Stop loss')} v={fmt(z.loss)} tone="down" />
          <Stat name={t('صافي سيناريو الصعود', 'Upside net')} v={fmt(z.gain)} />
          <Stat name={t('عمولة شراء', 'Buy fee')} v={fmt(z.buyFee, 4)} />
          <Stat name={t('عمولة بيع عند الهدف', 'Exit fee at target')} v={fmt(z.sellFee, 4)} />
          <Stat name={t('الانزلاق عند الهدف', 'Slippage at target')} v={fmt(z.slippage, 4)} />
          <Stat name={t('المخاطرة', 'Risk')} v={pct(z.risk)} />
          <Stat name={t('العائد للمخاطرة', 'Reward / risk')} v={fmt(z.ratio)} />
        </div>
      ) : (
        <p>{t('محتاج سيولة متاحة وسعر دخول ونسب موجبة.', 'Enter positive values with available funds.')}</p>
      )}
      <h3>{t('تأثير هبوط كل المراكز على الدفتر', 'Stress test on all holdings')}</h3>
      <div className="stats">
        {[5, 15, 30].map((x) => (
          <Stat
            key={x}
            name={'−' + x + '%'}
            v={fmt(v.equity == null ? null : v.equity - ((v.equity - a.cash - (a.locked || 0)) * x) / 100)}
          />
        ))}
      </div>
    </details>
  );
}
