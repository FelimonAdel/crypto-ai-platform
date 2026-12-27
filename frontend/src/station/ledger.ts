import Decimal from 'decimal.js';
import type { PortfolioState } from '../core/types';

export type Position = {
  locked?: number;
  symbol: string;
  qty: number;
  cost: number;
  opened: number;
  unknown?: boolean;
};
export type Entry = {
  kind: 'BUY' | 'SELL' | 'DEPOSIT' | 'WITHDRAW';
  time: number;
  symbol: string;
  qty: number;
  price: number;
  fee: number;
  realized?: number;
  note?: string;
};
export type DailyMark = { time: number; equity: number; funded: number };
export function changeSince(mark: DailyMark | undefined, book: Account, equity: number | null) {
  if (!mark || equity == null || book.sync || book.incomplete) return null;
  return new Decimal(equity).minus(mark.equity).minus(book.funded).plus(mark.funded).toNumber();
}
export type Account = {
  marks?: DailyMark[];
  cash: number;
  realized: number;
  funded: number;
  peak: number;
  positions: Position[];
  log: Entry[];
  opening?: Omit<Account, 'opening' | 'log'>;
  locked?: number;
  sync?: number;
  incomplete?: boolean;
};
export type Shelf = { name: string; books: Record<string, Account>; watch: string[] };
export type Wallet = {
  revision: string;
  books: Record<string, Account>;
  watch: string[];
  name?: string;
  others?: Shelf[];
};
export const empty = (): Account => ({ cash: 0, realized: 0, funded: 0, peak: 0, positions: [], log: [] });
export const asset = (s: string) => /^[\p{Lu}\p{Lo}\p{N}]{1,34}$/u.test(s);
const positive = (x: number) => Number.isFinite(x) && x > 0 && x <= 1e16;
const money = (n: Decimal) => n.toSignificantDigits(15).toNumber();

export function post(book: Account, e: Entry, quote: string, now = Date.now() / 1000): Account {
  const { qty, fee, price, symbol, time, kind } = e;
  if (
    book.sync ||
    !positive(qty) ||
    !positive(price) ||
    !Number.isFinite(fee) ||
    fee < 0 ||
    !positive(time) ||
    time > now + 2 ||
    !asset(quote)
  )
    throw Error('invalid');
  if ((kind === 'BUY' || kind === 'SELL') && book.log.some((x) => x.symbol === symbol && x.time > time))
    throw Error('time');
  const row = book.positions.find((p) => p.symbol === symbol);
  const positions = book.positions.filter((p) => p !== row);
  let cash = new Decimal(book.cash),
    real = new Decimal(book.realized),
    funded = new Decimal(book.funded);
  const value = new Decimal(qty).times(price);
  if (!positive(value.toNumber())) throw Error('amount');
  if (kind === 'DEPOSIT' || kind === 'WITHDRAW') {
    const change = kind === 'DEPOSIT' ? qty : -qty;
    cash = cash.plus(change);
    funded = funded.plus(change);
  } else {
    if (
      !asset(symbol) ||
      !symbol.endsWith(quote) ||
      symbol === quote ||
      row?.unknown ||
      time < (row?.opened ?? 0)
    )
      throw Error('pair');
    if (kind === 'BUY') {
      cash = cash.minus(value).minus(fee);
      positions.push({
        symbol,
        qty: money(new Decimal(row?.qty ?? 0).plus(qty)),
        cost: money(value.plus(fee).plus(row?.cost ?? 0)),
        opened: time,
      });
    } else if (kind === 'SELL' && row && qty <= row.qty && value.gte(fee)) {
      const remaining = new Decimal(row.qty).minus(qty);
      const cost = new Decimal(row.cost).times(qty).div(row.qty);
      cash = cash.plus(value).minus(fee);
      real = real.plus(value).minus(fee).minus(cost);
      e = { ...e, realized: money(value.minus(fee).minus(cost)) };
      if (remaining.gt(0))
        positions.push({
          ...row,
          qty: money(remaining),
          cost: money(new Decimal(row.cost).minus(cost)),
          opened: time,
        });
    } else throw Error('quantity');
  }
  if (cash.lt(-1e-10)) throw Error('cash');
  const peak = book.peak + (kind === 'DEPOSIT' ? qty : kind === 'WITHDRAW' ? -qty : 0);
  return {
    ...book,
    positions,
    peak: Math.max(0, peak),
    cash: Math.max(0, money(cash)),
    funded: money(funded),
    realized: money(real),
    log: [e, ...book.log],
  };
}
/** Rebuild a ledger from its transaction log. Entries are stored newest-first. */
export function rebuild(account: Account, rows: Entry[], quote: string, legacy?: Account) {
  if (account.sync) throw Error('locked');
  const seeds = account.opening ? [{ ...account.opening, log: [] }] : [empty()];
  if (!account.opening && legacy && !legacy.log.length) {
    const { opening: _, ...seed } = legacy;
    seeds.push(seed);
  }
  for (const seed of seeds) {
    if (seed.sync || seed.opening) continue;
    let original = seed;
    try {
      // Verify in original posting order before applying any requested edit.
      for (const entry of [...account.log].reverse()) original = post(original, entry, quote);
    } catch {
      continue;
    }
    if (
      original.cash !== account.cash ||
      original.realized !== account.realized ||
      original.funded !== account.funded ||
      !!original.incomplete !== !!account.incomplete ||
      original.positions.length !== account.positions.length ||
      account.positions.some(
        (p) =>
          !original.positions.some(
            (x) =>
              x.symbol === p.symbol &&
              x.qty === p.qty &&
              x.cost === p.cost &&
              x.opened === p.opened &&
              !!x.unknown === !!p.unknown,
          ),
      )
    )
      continue;
    const { log: _, ...opening } = seed;
    const book =
      rows.length < account.log.length
        ? [...rows].reverse().reduce((b, e) => post(b, e, quote), seed)
        : replay(rows, quote, seed);
    return { ...book, opening };
  }
  throw Error('history');
}

export function replay(log: Entry[], quote: string, seed = empty()): Account {
  const ordered = log
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.time - b.e.time || b.i - a.i)
    .map((x) => x.e);
  let book = seed;
  for (const e of ordered) book = post(book, e, quote);
  return book;
}

/**
 * Set the total account value directly by posting one dated adjustment.
 * Positions are valued at the prices supplied, so the result matches the screen.
 */
export function setTotal(
  book: Account,
  target: number,
  prices: Record<string, number>,
  quote: string,
  now = Date.now() / 1000,
): Account {
  if (book.sync || book.incomplete || !Number.isFinite(target) || target < 0 || target > 1e15)
    throw Error('amount');
  let held = new Decimal(0);
  for (const p of book.positions) {
    const px = prices[p.symbol];
    if (!positive(px)) throw Error('price');
    held = held.plus(new Decimal(px).times(p.qty));
  }
  const delta = new Decimal(target).minus(held.plus(book.cash)).toNumber();
  if (delta === 0) return book;
  const kind: Entry['kind'] = delta > 0 ? 'DEPOSIT' : 'WITHDRAW';
  const qty = Math.abs(delta);
  if (kind === 'WITHDRAW' && qty > book.cash + 1e-9) throw Error('cash');
  return post(
    book,
    {
      kind,
      time: now,
      symbol: quote,
      qty,
      price: 1,
      fee: 0,
      note: 'adjust',
    },
    quote,
    now,
  );
}

export function swap(book: Account, sell: Entry, to: string, at: number, buyFee: number, quote: string) {
  if (sell.kind !== 'SELL' || sell.symbol === to || !positive(at)) throw Error('swap');
  const cash = post(book, sell, quote);
  const qty = new Decimal(sell.price)
    .times(sell.qty)
    .minus(sell.fee)
    .minus(buyFee)
    .div(at)
    .toSignificantDigits(14, Decimal.ROUND_DOWN)
    .toNumber();
  return post(cash, { kind: 'BUY', symbol: to, price: at, fee: buyFee, time: sell.time, qty }, quote);
}
export function migrate(p?: PortfolioState): Wallet {
  const a = empty();
  if (p) {
    if (!Array.isArray(p.positions) || !Array.isArray(p.executions)) throw Error('legacy');
    a.realized = p.executions.reduce((n, r) => n + (r.realizedPnlUsd ?? 0), 0);
    a.funded = p.budget + (p.depositsUsd ?? 0) - (p.withdrawalsUsd ?? 0);
    for (const x of p.positions) {
      const qty = x.qty ?? x.amountUsd / x.entryPrice;
      if (!asset(x.symbol) || !positive(qty) || !positive(x.amountUsd)) throw Error('legacy');
      const pos = a.positions.find((r) => r.symbol === x.symbol) ?? {
        symbol: x.symbol,
        qty: 0,
        cost: 0,
        opened: 0,
        unknown: false,
      };
      if (!pos.qty) a.positions.push(pos);
      pos.qty += qty;
      pos.cost += x.amountUsd + (p.source === 'BINANCE_READ_ONLY_LOCAL' ? 0 : (x.feePaidUsd ?? 0));
      pos.opened = Math.max(x.addedAt, pos.opened);
      pos.unknown ||= Boolean(x.costBasisUnknown || x.costBasisPartial);
    }
    a.peak = a.funded;
    const cash = a.funded + a.realized - a.positions.reduce((n, r) => n + r.cost, 0);
    a.incomplete = cash < -0.00001 || p.source === 'BINANCE_READ_ONLY_LOCAL';
    a.cash = Math.max(0, cash);
    const { log: _, ...opening } = a;
    a.opening = opening;
  }
  return {
    revision: 'initial',
    books: { USDT: a },
    watch: p?.watchedSymbols ?? ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
  };
}
export function validateWallet(w: Wallet) {
  if (
    !w ||
    typeof w.revision !== 'string' ||
    !Array.isArray(w.watch) ||
    !w.watch.every(asset) ||
    !w.books?.USDT
  )
    throw Error('wallet');
  if (w.name !== undefined && (typeof w.name !== 'string' || !w.name.trim() || w.name.length > 40))
    throw Error('name');
  if (w.others) {
    if (
      !Array.isArray(w.others) ||
      w.others.length > 19 ||
      new Set([w.name ?? 'FELO', ...w.others.map((x) => x.name)]).size !== w.others.length + 1
    )
      throw Error('names');
    for (const x of w.others) {
      if (!x.name || 'others' in x) throw Error('shelf');
      validateWallet({ ...x, revision: 'nested' });
    }
  }
  for (const [q, b] of Object.entries(w.books)) {
    if (
      !asset(q) ||
      b.sync != null ||
      b.locked != null ||
      ![b.cash, b.realized, b.funded, b.peak].every(Number.isFinite) ||
      b.cash < 0 ||
      !Array.isArray(b.log) ||
      !Array.isArray(b.positions) ||
      new Set(b.positions.map((p) => p.symbol)).size !== b.positions.length ||
      b.positions.some(
        (p) =>
          !asset(p.symbol) ||
          p.locked != null ||
          !Number.isFinite(p.cost) ||
          p.cost < 0 ||
          !p.symbol.endsWith(q) ||
          !positive(p.qty) ||
          (!p.unknown && !positive(p.cost)) ||
          !Number.isFinite(p.opened),
      )
    )
      throw Error('ledger');
    if (
      b.marks != null &&
      (!Array.isArray(b.marks) ||
        b.marks.some(
          (m, i, marks) =>
            !positive(m.time) ||
            m.time > Date.now() / 1000 + 120 ||
            !positive(m.equity) ||
            !Number.isFinite(m.funded) ||
            (i > 0 && Math.floor(marks[i - 1].time / 86400) >= Math.floor(m.time / 86400)),
        ))
    )
      throw Error('marks');
    if (
      !b.incomplete &&
      !b.sync &&
      Math.abs(b.cash + b.positions.reduce((sum, p) => sum + p.cost, 0) - b.funded - b.realized) >
        1e-6 * Math.max(1, Math.abs(b.funded))
    )
      throw Error('balance');
    for (const e of b.log)
      if (
        !['BUY', 'SELL', 'DEPOSIT', 'WITHDRAW'].includes(e.kind) ||
        !positive(e.time) ||
        typeof e.symbol !== 'string' ||
        !asset(e.symbol) ||
        !e.symbol.endsWith(q) ||
        !positive(e.qty) ||
        !positive(e.price) ||
        !(e.fee >= 0 && Number.isFinite(e.fee))
      )
        throw Error('entry');
  }
  return w;
}
// An imported file may be internally balanced while its transaction history was edited.
export function restoreWallet(input: Wallet) {
  const wallet = validateWallet(input);
  for (const shelf of [wallet, ...(wallet.others ?? [])])
    for (const [q, b] of Object.entries(shelf.books)) {
      if (b.log.length > 5000 || b.peak < 0) throw Error('history');
      if (b.opening) {
        if ('opening' in b.opening || 'log' in b.opening) throw Error('seed');
        validateWallet({
          revision: 'seed',
          watch: [],
          books: { USDT: empty(), [q]: { ...b.opening, log: [] } },
        });
      }
      let trial: Account = b.opening ? { ...b.opening, log: [] } : empty();
      for (const entry of [...b.log].reverse()) {
        if (
          ['DEPOSIT', 'WITHDRAW'].includes(entry.kind) &&
          (entry.price !== 1 || entry.fee !== 0 || entry.symbol !== q)
        )
          throw Error('cash');
        trial = post(trial, entry, q);
        if (entry.realized != null && entry.realized !== trial.log[0].realized) throw Error('realized');
      }
      if (
        trial.cash !== b.cash ||
        trial.funded !== b.funded ||
        trial.realized !== b.realized ||
        trial.positions.length !== b.positions.length ||
        !!trial.incomplete !== !!b.incomplete ||
        b.positions.some(
          (p) =>
            !trial.positions.some(
              (x) =>
                x.symbol === p.symbol &&
                x.cost === p.cost &&
                x.qty === p.qty &&
                x.opened === p.opened &&
                !!x.unknown === !!p.unknown,
            ),
        )
      )
        throw Error('reconcile');
    }
  return wallet;
}
export function mark(book: Account, prices: Record<string, number>, exitRate: number) {
  const rows = book.positions.map((p) => {
    const price = prices[p.symbol];
    const value = positive(price) ? money(new Decimal(price).times(p.qty)) : null;
    return {
      ...p,
      value,
      avg: p.unknown ? null : money(new Decimal(p.cost).div(p.qty)),
      even: p.unknown ? null : money(new Decimal(p.cost).div(p.qty).div(new Decimal(1).minus(exitRate))),
      pnl:
        value == null || p.unknown
          ? null
          : money(new Decimal(value).times(new Decimal(1).minus(exitRate)).minus(p.cost)),
    };
  });
  const equity =
    rows.some((p) => p.value == null) || book.incomplete
      ? null
      : money(rows.reduce((s, p) => s.plus(p.value!), new Decimal(book.cash).plus(book.locked ?? 0)));
  const open =
    rows.some((p) => p.pnl == null) || book.incomplete
      ? null
      : money(rows.reduce((s, p) => s.plus(p.pnl!), new Decimal(0)));
  return {
    rows,
    equity,
    open,
    total: open == null || book.sync ? null : money(new Decimal(book.realized).plus(open)),
    drawdown: equity == null || book.peak <= 0 ? null : Math.max(0, 1 - equity / book.peak),
  };
}

export function switchLedger(w: Wallet, name: string, create = false): Wallet {
  const others = [...(w.others ?? []), { name: w.name ?? 'FELO', books: w.books, watch: w.watch }];
  const found = others.find((x) => x.name === name);
  if (!name.trim() || (create ? !!found : !found)) throw Error('name');
  const next = found ?? {
    name,
    books: { USDT: empty(), USDC: empty() },
    watch: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
  };
  return validateWallet({ ...next, revision: w.revision, others: others.filter((x) => x !== found) });
}

const header = 'time,kind,symbol,qty,price,fee,quote';
export function csv(book: Account, quote: string) {
  if (book.sync) throw Error('private');
  return [
    header,
    ...book.log
      .slice()
      .reverse()
      .map((e) => [e.time, e.kind, e.symbol, e.qty, e.price, e.fee, quote].join(',')),
  ].join('\r\n');
}
export function fromCSV(text: string, quote: string) {
  const [head, ...rows] = text.trim().split(/\r?\n/);
  if (head !== header || !rows.length || rows.length > 5000) throw Error('csv');
  const seen = new Set<string>();
  const entries = rows.map((row) => {
    const [ts, kind, symbol, qty, px, fee, q, ...rest] = row.split(',');
    const cash = ['DEPOSIT', 'WITHDRAW'].includes(kind);
    if (
      rest.length ||
      q !== quote ||
      !asset(q) ||
      !asset(symbol) ||
      ![ts, qty, px, fee].every((n) => /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(n)) ||
      (cash ? symbol !== q || +px !== 1 || +fee !== 0 : !['BUY', 'SELL'].includes(kind))
    )
      throw Error('csv');
    const key = [+ts, kind, symbol, +qty, +px, +fee].join('/');
    if (seen.has(key)) throw Error('duplicate');
    seen.add(key);
    return { time: +ts, kind: kind as Entry['kind'], symbol, qty: +qty, price: +px, fee: +fee };
  });
  return replay(entries.reverse(), quote);
}
