import { useState, type FormEvent } from 'react';
import { Plus, Undo2, WalletCards } from 'lucide-react';
import { post, swap, asset, type Entry } from './ledger';
import { type Station } from './store';
import { Stat, price, fmt, color, Time, pct } from './views';
import { Ledgers, PrivateRows, Simulator } from './accounts';
import { usePaperTrading } from '../hooks/usePaperTrading';

const stamp = (sec: number) => {
  const d = new Date(sec * 1000 - new Date(sec * 1000).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 19);
};

export function Wallet({ s }: { s: Station }) {
  const { tr: t, account: a, value: v, feed: f, quote: q, risk } = s;
  const [kind, pick] = useState('DEPOSIT'),
    [byAmount, mode] = useState(false);
  const [error, warn] = useState('');
  const [editAt, editSet] = useState<number | null>(null);
  const [limit, more] = useState(30);
  const [editing, remember] = useState('');
  const [amount, amountSet] = useState('');
  const [total, totalSet] = useState('');
  const trade = ['BUY', 'SELL', 'SWAP'].includes(kind);
  const pairs = Object.values(f.pairs).filter((i) => i.quote === q);
  const row = editAt != null ? a.log[editAt] : undefined;
  const cost = (risk.fee + risk.slip) / 100;

  function startEdit(index: number) {
    const e = a.log[index];
    if (!e) return;
    remember(JSON.stringify(e));
    pick(e.kind);
    mode(false);
    editSet(index);
    warn('');
    const box = document.getElementById('ledger-form');
    box?.scrollIntoView({ block: 'center' });
  }
  function stopEdit() {
    editSet(null);
    warn('');
  }
  function remove(index: number) {
    const e = a.log[index];
    if (!e) return;
    if (
      !confirm(
        e.symbol +
          ' · ' +
          e.qty +
          ' × ' +
          e.price +
          '\n' +
          t('حذف العملية دي من السجل؟ تقدر ترجّعها بزرار تراجع.', 'Delete this row? You can undo it.'),
      )
    )
      return;
    try {
      s.removeEntry(index);
      editSet(null);
      warn('');
      s.say(t('اتحذفت العملية. اضغط «تراجع» لو ده غلط.', 'Row deleted. Press Undo if that was a mistake.'));
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      warn(
        code === 'history'
          ? t(
              'رصيد البداية القديم مش مطابق للسجل. مفيش تغيير. لو عندك نسخة سليمة استرجعها من الضبط.',
              'Opening balance unavailable. No changes. Restore a verified backup in Settings.',
            )
          : code === 'cash' || code === 'quantity'
            ? t(
                'عملية تانية محتاجة السيولة أو الكمية دي. راجعها قبل الحذف.',
                'Another transaction depends on these funds or units.',
              )
            : t(
                'الحذف متوقف. راجع حالة التخزين وحدّث الصفحة.',
                'Cannot delete. Check device storage and reload.',
              ),
      );
    }
  }

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget,
      fields = new FormData(form);
    const val = (name: string) =>
      String(fields.get(name) ?? '')
        .trim()
        .toUpperCase();
    const coin = (key: string) => {
      const str = val(key);
      return str.endsWith(q) && str !== q ? str : str + q;
    };
    const symbol = trade ? coin('asset') : q,
      px = trade ? Number(val('price')) : 1;
    const qty = Number(val('qty')) / (byAmount && kind === 'BUY' ? px : 1);
    const date = String(fields.get('date') || '');
    const entry: Entry = {
      kind: kind === 'SWAP' ? 'SELL' : (kind as Entry['kind']),
      symbol,
      qty,
      price: px,
      fee: Number(val('fee')),
      time: date ? new Date(date).getTime() / 1000 : Math.floor(Date.now() / 1000),
    };
    try {
      if (
        trade &&
        (!asset(symbol) ||
          !(
            row?.symbol === symbol ||
            f.pairs[symbol]?.quote === q ||
            a.positions.some((p) => p.symbol === symbol)
          ))
      )
        throw Error('pair');
      if (kind === 'SWAP' && f.pairs[coin('to')]?.quote !== q) throw Error('pair');
      if (editAt != null) {
        if (!row || JSON.stringify(row) !== editing || row.kind !== kind)
          return warn(t('السجل اتغير. افتح العملية من جديد.', 'Ledger changed. Reopen this entry.'));
        s.editEntry(editAt, entry);
        editSet(null);
      } else {
        const result =
          kind === 'SWAP'
            ? swap(a, entry, coin('to'), Number(val('nextPrice')), Number(val('nextFee')), q)
            : post(a, entry, q);
        s.commit(result);
      }
      mode(false);
      form.reset();
      amountSet('');
      warn('');
      s.say(t('اتضافت للدفتر. راجع حالة الحفظ.', 'Added to ledger. Check save status.'));
    } catch (e) {
      warn(
        e instanceof Error && e.message === 'cash'
          ? t(
              'السيولة مش كفاية بعد العمولة. سجّل الإيداع الأول.',
              'Insufficient cash including fees. Record a deposit first.',
            )
          : editAt != null
            ? t(
                'التعديل مش متوازن مع باقي السجل. راجع الكمية أو التاريخ.',
                'This edit would unbalance the ledger. Check quantity or date.',
              )
            : t(
                'راجع الزوج والكمية والتاريخ والعمولة. سجّل العمليات بالترتيب.',
                'Check pair, quantity, time and fee. Record trades in order.',
              ),
      );
    }
  }
  const kinds = [
    ['DEPOSIT', t('إيداع', 'Deposit')],
    ['BUY', t('شراء', 'Buy')],
    ['SELL', t('بيع', 'Sell')],
    ['SWAP', t('تحويل', 'Swap')],
    ['WITHDRAW', t('سحب', 'Withdraw')],
  ];
  const input = (key: string, title: string, optional = false, value?: number) => (
    <label>
      {title}
      <input
        type="number"
        step="any"
        name={key}
        min="0"
        placeholder={optional ? '0' : '0.00'}
        defaultValue={value == null ? undefined : value}
        required={!optional}
      />
    </label>
  );
  const guess = Number(amount);
  return (
    <>
      <section className="box">
        <div className="line">
          <h3>
            <WalletCards />
            {s.bridge ? t('حساب Binance للقراءة', 'Binance read-only') : t('رصيد الدفتر', 'Ledger balance')}
          </h3>
          <select
            aria-label="Currency"
            value={q}
            disabled={!!s.bridge}
            onChange={(e) => {
              totalSet('');
              mode(false);
              s.setQuote(e.target.value);
              editSet(null);
              warn('');
            }}
          >
            {[
              ...new Set([
                'USDT',
                'USDC',
                'EUR',
                ...Object.keys(s.wallet.books),
                ...Object.values(f.pairs).map((i) => i.quote),
              ]),
            ]
              .sort()
              .map((x) => (
                <option key={x}>{x}</option>
              ))}
          </select>
        </div>
        <div className="stats">
          <Stat name={t('قيمة السوق والسيولة', 'Equity')} v={fmt(v.equity)} />
          <Stat name={t('سيولة', 'Cash')} v={a.incomplete ? '—' : fmt(a.cash)} />
          <Stat
            name={t('ربح محقق', 'Realized')}
            v={s.bridge ? '—' : fmt(a.realized)}
            tone={color(a.realized)}
          />
          <Stat name={t('ربح مفتوح تقديري', 'Estimated unrealized')} v={fmt(v.open)} tone={color(v.open)} />
          <Stat name={t('النتيجة الصافية', 'Net P&L')} v={fmt(v.total)} tone={color(v.total)} />
          <Stat
            name={t('تراجع من أعلى قمة', 'Drawdown from peak')}
            v={pct(v.drawdown)}
            tone={v.drawdown && v.drawdown > s.risk.drawdown / 100 ? 'down' : ''}
          />
        </div>
        <small>
          {q} ·{' '}
          {t(
            'الربح المفتوح بيخصم تقدير البيع. كل عملة تسعير ليها دفتر مستقل. نفس الأرقام دي هي اللي بتظهر في الرئيسية.',
            'Unrealized P&L includes estimated exit costs. Separate ledgers by quote. These are the same numbers shown on the home page.',
          )}
        </small>
      </section>
      <small role="status">
        {s.error
          ? t('فشل الحفظ', 'Save failed')
          : s.bridge
            ? t('أرصدة الجلسة بس', 'Session only')
            : s.saving
              ? t('جاري الحفظ', 'Saving')
              : t('محفوظ على الجهاز', 'Saved on device')}
      </small>
      <Ledgers s={s} />
      <PrivateRows s={s} />
      {!s.bridge && (
        <section className="box">
          <h3>{t('إجمالي رأس المال', 'Total capital')}</h3>
          <div className="stats">
            <Stat name={t('إجمالي المحفظة الآن', 'Account value now')} v={fmt(v.equity)} />
            <Stat name={t('صافي الإيداعات', 'Net funding')} v={fmt(a.funded)} />
            <Stat
              name={t('قيمة المراكز', 'Holdings value')}
              v={fmt(v.equity == null ? null : v.equity - a.cash)}
            />
          </div>
          <p>
            {t(
              'لو الرقم الكلي مش مطابق لفلوسك الحقيقية، اكتبه هنا وخلاص. بيتسجل كتسوية بتاريخ النهارده في السجل، وبتقدر تمسحها.',
              'If the total does not match your real money, type it here. It is recorded as one dated adjustment in the log and you can delete it.',
            )}
          </p>
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault();
              const target = Number(total);
              if (!total.trim() || !(target >= 0)) return warn(t('راجع المبلغ', 'Check the amount'));
              if (
                !confirm(
                  t('الإجمالي الجديد شامل العملات والسيولة', 'New total including holdings and cash') +
                    ' · ' +
                    target +
                    ' ' +
                    q,
                )
              )
                return;
              try {
                s.changeTotal(target);
                totalSet('');
                warn('');
                s.say(t('اتظبط الإجمالي.', 'Total updated.'));
              } catch (err) {
                warn(
                  err instanceof Error && err.message === 'cash'
                    ? t(
                        'المبلغ أقل من قيمة مراكزك. امسح أو عدّل المراكز الأول.',
                        'That is below your holdings value. Edit or remove positions first.',
                      )
                    : t(
                        'مش قادر أظبط الإجمالي. راجع الأسعار الحالية.',
                        'Could not set the total. Check live prices.',
                      ),
                );
              }
            }}
          >
            <label>
              {t('المبلغ الإجمالي', 'Total amount')} · {q}
              <input
                type="number"
                step="any"
                min="0"
                value={total}
                placeholder={v.equity == null ? '0.00' : v.equity.toFixed(2)}
                onChange={(e) => totalSet(e.target.value)}
              />
            </label>
            <button className="primary">{t('اضبط الإجمالي', 'Set total')}</button>
          </form>
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <Simulator s={s} />
      {v.rows.map((p) => (
        <section className="box" key={p.symbol}>
          <div className="line">
            <h3>{p.symbol}</h3>
            <button
              onClick={() => {
                s.focusOn(p.symbol);
                location.hash = 'advanced';
              }}
            >
              {t('تحليل', 'Analysis')} ↗
            </button>
          </div>
          <div className="stats">
            <Stat
              name={t('سعر حالي', 'Price')}
              v={<span data-price={p.symbol}>{price(f.prices[p.symbol])}</span>}
            />
            <Stat name={t('كمية', 'Units')} v={price(p.qty)} />
            <Stat name={t('متوسط شامل رسوم الشراء', 'Average incl. buy fees')} v={price(p.avg)} />
            <Stat name={t('تعادل تقديري', 'Est. break-even')} v={price(p.even)} />
            <Stat name={t('القيمة', 'Value')} v={fmt(p.value)} />
            <Stat name={t('ربح مفتوح', 'Open P&L')} tone={color(p.pnl)} v={fmt(p.pnl)} />
          </div>
        </section>
      ))}
      {!s.bridge && (
        <section className="box" id="ledger-form">
          <h3>
            <Plus />
            {editAt != null
              ? t('تعديل العملية رقم ', 'Edit row ') + (editAt + 1)
              : t('سجّل عملية حصلت بالفعل', 'Record an existing transaction')}
          </h3>
          <p>
            {t(
              'لو بتبدأ من الصفر سجّل الإيداع قبل الشراء. مفيش أي أوامر هتتبعت لـ Binance.',
              'Record starting cash before purchases. Nothing is sent to Binance.',
            )}
          </p>
          <div className="chips">
            {kinds.map(([id, n]) => (
              <button
                key={id}
                className={id === kind ? 'on' : ''}
                onClick={() => {
                  editSet(null);
                  mode(false);
                  pick(id);
                  warn('');
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <form key={kind + q + (row?.time ?? 'new') + editAt} className="fields" onSubmit={submit}>
            <datalist id="pairs">
              {pairs.map((i) => (
                <option value={i.symbol} key={i.symbol} />
              ))}
            </datalist>
            {trade && (
              <>
                <label>
                  {kind === 'BUY' ? t('العملة', 'Coin') : t('العملة المباعة', 'Sold asset')}
                  {kind === 'BUY' ? (
                    <input
                      name="asset"
                      list="pairs"
                      required
                      placeholder={'BTC' + q}
                      defaultValue={row?.symbol}
                    />
                  ) : (
                    <select name="asset" required defaultValue={row?.symbol}>
                      {row && !a.positions.some((p) => p.symbol === row.symbol) && (
                        <option>{row.symbol}</option>
                      )}
                      {a.positions.map((p) => (
                        <option key={p.symbol}>{p.symbol}</option>
                      ))}
                    </select>
                  )}
                </label>
                {input('price', t('سعر التنفيذ', 'Fill price') + ' · ' + q, false, row?.price)}
                {input('fee', t('عمولة مدفوعة', 'Fee paid') + ' · ' + q, true, row?.fee)}
              </>
            )}
            {kind === 'BUY' && editAt == null && (
              <label>
                {t('طريقة الإدخال', 'Enter by')}
                <select value={+byAmount} onChange={(e) => mode(e.target.value === '1')}>
                  <option value="0">{t('عدد الوحدات', 'Units')}</option>
                  <option value="1">{t('المبلغ المستثمر', 'Amount')}</option>
                </select>
              </label>
            )}
            <label>
              {!trade || (kind === 'BUY' && byAmount)
                ? t('المبلغ', 'Amount') + ' · ' + q
                : t('الكمية', 'Quantity')}
              <input
                type="number"
                step="any"
                name="qty"
                min="0"
                required
                defaultValue={row?.qty}
                onChange={(e) => amountSet(e.target.value)}
              />
            </label>
            {kind === 'SWAP' && (
              <>
                <label>
                  {t('العملة الجديدة', 'New asset')}
                  <input name="to" list="pairs" required />
                </label>
                {input('nextPrice', t('سعر شرائها', 'New price'))}
                {input('nextFee', t('عمولة الشراء', 'Buy fee'), true)}
              </>
            )}
            <label>
              {t('التاريخ المحلي، أو دلوقتي', 'Local time, defaults to now')}
              <input
                type="datetime-local"
                step="1"
                name="date"
                defaultValue={row ? stamp(row.time) : undefined}
              />
            </label>
            <button className="primary" disabled={s.error}>
              {editAt != null ? t('حفظ التعديل', 'Save edit') : t('حفظ العملية', 'Save transaction')}
            </button>
            {editAt != null && (
              <button type="button" onClick={stopEdit}>
                {t('إلغاء التعديل', 'Cancel edit')}
              </button>
            )}
          </form>
          {trade && (
            <small>
              {t('التكلفة التقديرية قبل الحفظ: ', 'Estimated cost before saving: ')}
              {t('عمولة ', 'fee ')}
              {s.risk.fee}% + {t('انزلاق ', 'slippage ')}
              {s.risk.slip}% = <b dir="ltr">{fmt(cost * 100, 3)}%</b>{' '}
              {t(
                'لكل ناحية. التعادل بيحسب تكلفة الشراء والبيع.',
                'per side. Break-even includes both sides.',
              )}
              {guess > 0 && kind === 'BUY' && byAmount && (
                <>
                  {' '}
                  {t('على مبلغ ', 'On ')}
                  <b dir="ltr">{fmt(guess)}</b> {q} = <b dir="ltr">{fmt(guess * cost)}</b> {q}
                </>
              )}
            </small>
          )}
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      {!s.bridge && (
        <section className="box">
          <div className="line">
            <h3>{t('سجل العمليات', 'Transactions')}</h3>
            {s.canUndo && !s.bridge && (
              <button
                onClick={() => {
                  if (s.undo()) s.say(t('رجعت آخر تغيير.', 'Last change undone.'));
                  else s.say(t('مفيش تغيير أرجعه.', 'Nothing to undo.'));
                }}
              >
                <Undo2 size={15} />
                {t('تراجع', 'Undo')}
              </button>
            )}
          </div>
          {a.log.length === 0 && (
            <p>{t('لسه مفيش عمليات في الدفتر الجديد.', 'No transactions in this ledger yet.')}</p>
          )}
          {a.log.slice(0, limit).map((e, i) => (
            <div className="line row" key={e.time + '-' + e.symbol + '-' + i}>
              <span>
                {kinds.find((x) => x[0] === e.kind)?.[1] ?? e.kind} · {e.symbol}
                {e.note === 'adjust' && <small> · {t('تسوية', 'adjustment')}</small>}
                <small>
                  <Time ts={e.time} />
                </small>
              </span>
              <b dir="ltr">
                {price(e.qty)} × {price(e.price)}
                <small>
                  {t('رسوم', 'Fee')} {price(e.fee)} {q}
                </small>
              </b>
              {!s.bridge && (
                <span className="rowActions">
                  <button className="small" onClick={() => startEdit(i)}>
                    {t('تعديل', 'Edit')}
                  </button>
                  <button className="small danger" onClick={() => remove(i)}>
                    {t('حذف', 'Delete')}
                  </button>
                </span>
              )}
            </div>
          ))}
          {limit < a.log.length && (
            <button onClick={() => more(limit + 30)}>{t('عمليات أقدم', 'Older entries')}</button>
          )}
        </section>
      )}
      {!s.bridge && <Paper s={s} />}
    </>
  );
}

function Paper({ s }: { s: Station }) {
  const { tr: t, focus, feed: f } = s;
  const sim = usePaperTrading();
  const [amt, amount] = useState('');
  const px = f.prices[focus];
  return (
    <details className="box">
      <summary>{t('محاكاة منفصلة • تداول ورقي', 'Separate paper account')}</summary>
      <p>
        {t(
          'رصيد افتراضي للتجربة فقط. رسوم ٠٫١٪ وانزلاق ٠٫٠٥٪ لكل اتجاه. أرقامها مش جزء من محفظتك.',
          'Simulation only. 0.1% fee and 0.05% slippage per side. Its numbers are not part of your wallet.',
        )}
      </p>
      <div className="stats">
        <Stat name="USDT" v={fmt(sim.stats.cashUsd)} />
        <Stat name={t('المغلق', 'Closed')} v={sim.stats.closedCount} />
        <Stat name={t('ربح ورقي', 'Paper P&L')} v={fmt(sim.stats.realizedPnlUsd)} />
      </div>
      <form
        className="fields"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!px || +amt * 1.001 > sim.stats.cashUsd || +amt <= 0 || f.pairs[focus]?.quote !== 'USDT')
            return;
          await sim.openTrade({
            amountUsd: +amt,
            entryPrice: px,
            symbol: focus,
            base: f.pairs[focus].base,
            strategyVersion: 'manual-paper',
          });
          amount('');
        }}
      >
        <label>
          {focus} · USDT
          <input
            type="number"
            value={amt}
            min="0.01"
            step="any"
            max={sim.stats.cashUsd / 1.001}
            onChange={(e) => amount(e.target.value)}
            required
          />
        </label>
        <button disabled={!px || f.pairs[focus]?.quote !== 'USDT'}>
          {t('جرّب شراء بالسعر الحالي', 'Simulate at current price')}
        </button>
      </form>
      {sim.trades.map((r) => (
        <div key={r.id} className="line row">
          <b>
            {r.symbol} · {price(r.entryPrice)}
          </b>
          {r.status === 'OPEN' ? (
            <button disabled={!f.prices[r.symbol]} onClick={() => sim.closeTrade(r.id, f.prices[r.symbol])}>
              {t('إغلاق ورقي', 'Paper close')}
            </button>
          ) : (
            fmt(r.realizedPnlUsd)
          )}
        </div>
      ))}
    </details>
  );
}
