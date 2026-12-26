import { useState, type FormEvent } from 'react';
import { Plus, WalletCards } from 'lucide-react';
import { empty, post, swap, asset, validateWallet, type Account, type Entry } from './ledger';
import { type Station } from './store';
import { Stat, price, fmt, color, time, pct } from './views';
import { normalizeLoopbackBridgeUrl } from '../core/localBridge';
import { usePaperTrading } from '../hooks/usePaperTrading';

export function Wallet({ s }: { s: Station }) {
  const { tr: t, account: a, value: v, feed: f, quote: q } = s;
  const [kind, pick] = useState('DEPOSIT'),
    [byAmount, mode] = useState(false);
  const [error, warn] = useState('');
  const trade = ['BUY', 'SELL', 'SWAP'].includes(kind);
  const pairs = Object.values(f.pairs).filter((i) => i.quote === q);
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
        (!asset(symbol) || !(f.pairs[symbol]?.quote === q || a.positions.some((p) => p.symbol === symbol)))
      )
        throw Error('pair');
      if (kind === 'SWAP' && f.pairs[coin('to')]?.quote !== q) throw Error('pair');
      const result =
        kind === 'SWAP'
          ? swap(a, entry, coin('to'), Number(val('nextPrice')), Number(val('nextFee')), q)
          : post(a, entry, q);
      s.commit(result);
      form.reset();
      warn('');
      s.say(t('اتسجلت في محفظتك على الجهاز.', 'Saved on this device.'));
    } catch (e) {
      warn(
        e instanceof Error && e.message === 'cash'
          ? t(
              'السيولة مش كفاية بعد العمولة. سجّل الإيداع الأول.',
              'Insufficient cash including fees. Record a deposit first.',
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
  const input = (key: string, title: string, optional = false) => (
    <label>
      {title}
      <input
        type="number"
        step="any"
        name={key}
        min="0"
        placeholder={optional ? '0' : '0.00'}
        required={!optional}
      />
    </label>
  );
  return (
    <>
      <section className="box">
        <div className="line">
          <h3>
            <WalletCards />
            {s.bridge ? t('قراءة محلية مؤقتة', 'Temporary local view') : t('رصيد الدفتر', 'Ledger balance')}
          </h3>
          <select
            aria-label="Currency"
            value={q}
            disabled={!!s.bridge}
            onChange={(e) => {
              s.setQuote(e.target.value);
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
          <Stat name={t('سيولة', 'Cash')} v={fmt(a.cash)} />
          <Stat
            name={t('ربح محقق', 'Realized')}
            v={s.bridge ? '—' : fmt(a.realized)}
            tone={color(a.realized)}
          />
          <Stat name={t('ربح مفتوح تقديري', 'Estimated unrealized')} v={fmt(v.open)} tone={color(v.open)} />
          <Stat name={t('النتيجة الصافية', 'Net P&L')} v={fmt(v.total)} tone={color(v.total)} />
          <Stat name={t('تراجع مرصود', 'Observed drawdown')} v={pct(v.drawdown)} />
        </div>
        <small>
          {q} ·{' '}
          {t(
            'الربح المفتوح بيخصم تقدير البيع. كل عملة تسعير ليها دفتر مستقل.',
            'Unrealized P&L includes estimated exit costs. Separate ledgers by quote.',
          )}
        </small>
      </section>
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
        <section className="box">
          <h3>
            <Plus />
            {t('سجّل عملية حصلت بالفعل', 'Record an existing transaction')}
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
                  pick(id);
                  warn('');
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <form key={kind + q} className="fields" onSubmit={submit}>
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
                    <input name="asset" list="pairs" required placeholder={'BTC' + q} />
                  ) : (
                    <select name="asset" required>
                      {a.positions.map((p) => (
                        <option key={p.symbol}>{p.symbol}</option>
                      ))}
                    </select>
                  )}
                </label>
                {input('price', t('سعر التنفيذ', 'Fill price') + ' · ' + q)}
                {input('fee', t('عمولة مدفوعة', 'Fee paid') + ' · ' + q, true)}
              </>
            )}
            {kind === 'BUY' && (
              <label>
                {t('طريقة الإدخال', 'Enter by')}
                <select value={+byAmount} onChange={(e) => mode(e.target.value === '1')}>
                  <option value="0">{t('عدد الوحدات', 'Units')}</option>
                  <option value="1">{t('المبلغ المستثمر', 'Amount')}</option>
                </select>
              </label>
            )}
            {input(
              'qty',
              !trade || (kind === 'BUY' && byAmount)
                ? t('المبلغ', 'Amount') + ' · ' + q
                : t('الكمية', 'Quantity'),
            )}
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
              <input type="datetime-local" name="date" />
            </label>
            <button className="primary" disabled={s.error}>
              {t('حفظ العملية', 'Save transaction')}
            </button>
          </form>
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <section className="box">
        <h3>{t('سجل العمليات', 'Transactions')}</h3>
        {a.log.length === 0 && (
          <p>{t('لسه مفيش عمليات في الدفتر الجديد.', 'No transactions in this ledger yet.')}</p>
        )}
        {a.log.slice(0, 100).map((e, i) => (
          <div className="line row" key={i}>
            <span>
              {kinds.find((x) => x[0] === e.kind)?.[1]} · {e.symbol}
              <small>{time(e.time)}</small>
            </span>
            <b dir="ltr">
              {price(e.qty)} × {price(e.price)}
              <small>
                {t('رسوم', 'Fee')} {price(e.fee)} {q}
              </small>
            </b>
          </div>
        ))}
      </section>
      <Paper s={s} />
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
          'رصيد افتراضي للتجربة فقط. رسوم ٠٫١٪ وانزلاق ٠٫٠٥٪ لكل اتجاه.',
          'Simulation only. 0.1% fee and 0.05% slippage per side.',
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
export function Bridge({ s }: { s: Station }) {
  const { tr: t } = s;
  const [busy, wait] = useState(false);
  async function connect(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const data = new FormData(ev.currentTarget);
    const base = normalizeLoopbackBridgeUrl(String(data.get('url'))),
      token = String(data.get('token') || '');
    if (!base) return s.say(t('استخدم عنوان الجهاز المحلي', 'Loopback addresses only'));
    wait(true);
    try {
      const res = await fetch(base + '/api/binance/portfolio?refresh=1', {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: token ? { 'x-local-sync-token': token } : {},
      });
      if (!res.ok) throw Error();
      const r = await res.json();
      if (
        !r.permissions?.checked ||
        !r.permissions?.read_only_safe ||
        !Array.isArray(r.positions) ||
        Math.abs(r.synced_at - Date.now() / 1000) > 90
      )
        throw Error();
      const account: Account = {
        ...empty(),
        sync: r.synced_at,
        cash: r.free_usdt,
        incomplete: Boolean(
          r.dust_assets?.length || r.unpriced_assets?.length || r.usdc_qty || r.locked_usdt,
        ),
        positions: r.positions.map((p: Record<string, number>) => ({
          symbol: p.symbol,
          qty: p.qty,
          cost: p.amount_usd,
          unknown: !p.cost_basis_known || p.cost_basis_partial || p.locked_qty > 0,
          opened: r.synced_at,
        })),
      };
      validateWallet({ revision: 'sync', watch: [], books: { USDT: account } });
      s.setQuote('USDT');
      s.setBridge(account);
      location.hash = 'portfolio';
    } catch {
      s.say(
        t(
          'المزامنة متوقفة. راجع الجسر المحلي وصلاحية القراءة فقط.',
          'Sync blocked. Check your local bridge and read-only permissions.',
        ),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <details className="box">
      <summary>{t('ربط Binance للقراءة فقط على الكمبيوتر', 'Local read-only Binance bridge')}</summary>
      <p>
        {t(
          'بيقرأ لقطة مؤقتة من الجسر على نفس الجهاز. مفاتيح Binance بتفضل على الكمبيوتر. القرار بيتوقف بعد ٩٠ ثانية أو مع رصيد غير محسوب.',
          'Temporary view on this computer. Keep Binance keys on the local backend. Pauses after 90 seconds or if balances are incomplete.',
        )}
      </p>
      <form className="fields" onSubmit={connect}>
        <label>
          Loopback URL
          <input name="url" defaultValue="http://127.0.0.1:8000" />
        </label>
        <label>
          {t('رمز الجسر المحلي فقط', 'Local bridge token only')}
          <input name="token" autoComplete="off" type="password" />
        </label>
        <button disabled={busy}>{t('قراءة الرصيد', 'Read balances')}</button>
      </form>
    </details>
  );
}
