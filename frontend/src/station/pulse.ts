// Shared by the browser and the Telegram runner. Minute signals are observations, not orders.
import { binance } from '../live/quotes';
import type { Feed, Book } from './feed';
import { bookOK, marketGate, type Decision, type Risk } from './engine';
import type { Account } from './ledger';

export type Row = { end: number; close: number; high: number; volume: number; buy: number };
export type Speed = {
  symbol: string;
  last: number;
  one: number;
  three: number;
  five: number;
  fifteen: number;
  volume: number;
  buy: number;
  noise: number;
  draw: number;
  prior: number;
};
export type Scan = {
  anchor: number;
  size: number;
  rows: Record<string, Row[]>;
  stats: Record<string, Speed>;
  check: string[];
};
export function decode(raw: unknown[][], anchor: number) {
  const rows = raw
    .filter((x) => +String(x[6]) < anchor)
    .slice(-61)
    .map((x) => {
      const [open, first, high, low, close, , finish, volume, , , buy] = x.map(Number);
      if (
        ![open, first, high, low, close, finish, volume, buy].every(Number.isFinite) ||
        open % 60000 !== 0 ||
        finish !== open + 59999 ||
        low <= 0 ||
        Math.min(first, close) < low ||
        Math.max(first, close) > high ||
        buy < 0 ||
        buy > volume ||
        volume < 0
      )
        throw Error('invalid candle');
      return { end: finish + 1, high, close, volume, buy };
    });
  if (rows.length !== 61 || rows.some((x, i) => x.end !== anchor - (60 - i) * 60000))
    throw Error('incomplete');
  return rows;
}
export function momentum(symbol: string, a: Row[]): Speed {
  const last = a[a.length - 1].close;
  const ret = (n: number) => last / a[a.length - 1 - n].close - 1;
  const dollars = (n: Row[]) => n.reduce((acc, r) => acc + r.volume, 0);
  const v = dollars(a.slice(-3)),
    base = dollars(a.slice(-33, -3));
  if (!(v > 0 && base > 0)) throw Error('illiquid');
  return {
    symbol,
    last,
    one: ret(1),
    three: ret(3),
    five: ret(5),
    fifteen: ret(15),
    volume: (v * 10) / base,
    buy: a.slice(-3).reduce((s, r) => s + r.buy, 0) / v,
    noise: Math.sqrt(
      a.slice(-30).reduce((s, r, i) => s + (r.close / a[a.length - 31 + i].close - 1) ** 2, 0) / 30,
    ),
    prior: Math.max(...a.slice(-16, -1).map((z) => z.close)),
    draw: 1 - last / Math.max(...a.slice(-15).map((z) => z.high)),
  };
}
export function ranking(stats: Record<string, Speed>) {
  const btc = stats.BTCUSDT;
  if (!btc || btc.three < -0.006 || btc.five < -0.01) return [];
  return Object.values(stats)
    .filter(
      (x) =>
        x.one > 0 &&
        x.one <= 0.006 &&
        x.three >= Math.max(0.0015, 1.35 * x.noise) &&
        x.three < 0.012 &&
        x.five >= 0.001 &&
        x.five < 0.018 &&
        x.fifteen > 0 &&
        x.fifteen < 0.03 &&
        x.volume >= 1.35 &&
        x.buy >= 0.55 &&
        x.draw < 0.0035 &&
        x.last >= x.prior * 0.999 &&
        x.noise < 0.005 &&
        (x.symbol === 'BTCUSDT' || x.five > btc.five + 0.0005),
    )
    .sort((a, b) => strength(b, btc) - strength(a, btc) || a.symbol.localeCompare(b.symbol));
}
function strength(x: Speed, b: Speed) {
  return (
    (x.three + x.five - b.five) / Math.max(x.noise, 0.0008) +
    Math.log(Math.min(5, x.volume)) +
    (x.buy - 0.5) * 5 -
    x.draw * 1000
  );
}
export async function collectMinute(symbols: string[], anchor: number, stop: () => boolean = () => false) {
  const names = [...new Set(['BTCUSDT', ...symbols])];
  const rows: Scan['rows'] = {},
    stats: Scan['stats'] = {};
  let index = 0;
  const task = async () => {
    while (index < names.length && !stop()) {
      const symbol = names[index++];
      try {
        const bars = await binance<unknown[][]>(
          '/api/v3/klines?symbol=' +
            encodeURIComponent(symbol) +
            '&interval=1m&limit=61&endTime=' +
            (anchor - 1),
        );
        rows[symbol] = decode(bars, anchor);
        stats[symbol] = momentum(symbol, rows[symbol]);
      } catch {
        /* A missing interval never gets imputed. */
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, task));
  return {
    anchor,
    rows,
    stats,
    size: names.length,
    check: ranking(stats)
      .slice(0, 3)
      .map((x) => x.symbol),
  };
}
export type Signal = {
  anchor: number;
  age: number;
  requested: number;
  count: number;
  reason: 'loading' | 'stale' | 'risk' | 'incomplete' | 'no_move' | 'checks' | 'watch' | 'action';
  watch?: Speed & {
    spread: number;
    cost: number;
    flow: number;
    vs?: string;
    relative?: number;
    price: number;
  };
  fading?: { symbol: string; drop: number; gain: number };
};
export function confirm(b: Book | undefined, px: number, clock: number) {
  return (
    b &&
    bookOK(b, px, clock) &&
    b.spread < 0.001 &&
    b.imbalance > -0.35 &&
    b.flow > 0.03 &&
    Math.min(b.bidSize, b.askSize) >= 10000
  );
}
export function pulse(
  feed: Feed,
  scan: Scan | undefined,
  account: Account,
  risk: Risk,
  d?: Decision,
): Signal {
  const age = feed.clock - (scan?.anchor ?? 0);
  const out: Signal = {
    anchor: scan?.anchor ?? 0,
    age,
    requested: scan?.size ?? 0,
    count: scan ? Object.keys(scan.stats).length : 0,
    reason: 'loading',
  };
  if (!feed.ready || age < 0 || age >= 90000 || !scan) {
    out.reason = scan || !feed.ready ? 'stale' : 'loading';
    return out;
  }
  const positions = [...account.positions].sort(
    (a, b) => b.qty * feed.prices[b.symbol] - a.qty * feed.prices[a.symbol],
  );
  const rate = (risk.fee + risk.slip) / 100;
  for (const p of positions) {
    const px = feed.prices[p.symbol],
      x = scan.stats[p.symbol],
      rows = scan.rows[p.symbol],
      b = feed.books[p.symbol];
    if (
      !x ||
      !px ||
      !rows ||
      p.unknown ||
      !p.cost ||
      !b ||
      feed.clock - b.time > 27000 ||
      feed.clock < b.time - 3000 ||
      p.opened * 1000 > scan.anchor - 180000
    )
      continue;
    const peak = Math.max(
      0,
      ...rows
        .slice(-15)
        .filter((r) => r.end - 60000 >= 1000 * p.opened)
        .map((r) => r.high),
    );
    const drop = 1 - px / peak;
    const gain = (px * p.qty * (1 - rate)) / p.cost - 1;
    if (
      peak * p.qty * (1 - rate) > p.cost &&
      drop >= Math.max(0.004, 2 * x.noise) &&
      x.three < 0 &&
      x.buy < 0.48 &&
      b.flow < 0
    ) {
      out.fading = { symbol: p.symbol, drop, gain };
      break;
    }
  }
  if (d && ['BUY', 'SWITCH', 'SELL', 'REDUCE'].includes(d.action)) {
    out.reason = 'action';
    return out;
  }
  if (
    !scan.stats.BTCUSDT ||
    out.count < Math.max(3, Math.ceil(scan.size * 0.8)) ||
    account.incomplete ||
    positions.some((p) => !scan.stats[p.symbol] || !feed.prices[p.symbol] || p.unknown) ||
    (account.sync && feed.clock / 1000 - account.sync > 90) ||
    (d && ['storage', 'missing', 'other', 'offline', 'book'].includes(d.reason))
  ) {
    out.reason = 'incomplete';
    return out;
  }
  const gate = marketGate(feed);
  if (gate.stressed || scan.stats.BTCUSDT.three < -0.006 || scan.stats.BTCUSDT.five < -0.01) {
    out.reason = 'risk';
    return out;
  }
  const current = positions[0];
  out.reason = scan.check.length ? 'checks' : 'no_move';
  for (const symbol of scan.check) {
    const x = scan.stats[symbol],
      b = feed.books[symbol],
      px = feed.prices[symbol];
    if (
      !x ||
      !px ||
      !feed.universe.some((p) => p.symbol === symbol) ||
      positions.some((p) => p.symbol === symbol) ||
      !confirm(b, px, feed.clock) ||
      Math.abs(px / x.last - 1) > 0.003
    )
      continue;
    const old = current && feed.books[current.symbol];
    if (current && !bookOK(old, feed.prices[current.symbol], feed.clock)) continue;
    const cost = rate * (current ? 3 : 2) + b.spread + (old?.spread ?? 0);
    const relative = x.five - (current ? scan.stats[current.symbol].five : 0);
    if (current && relative <= cost + 0.001) continue;
    out.watch = { ...x, price: px, spread: b.spread, cost, flow: b.flow, vs: current?.symbol, relative };
    out.reason = 'watch';
    break;
  }
  return out;
}
// Immutable watch observations. Exact post-issue 15m endpoint, never a later substitute.
export type Observation = {
  key: string;
  symbol: string;
  issued: number;
  due: number;
  price: number;
  cost: number;
  anchor: number;
  vs?: string;
  heldPrice?: number;
};
export type Outcome = { key: string; due: number; gross: number; net: number; relative?: number };
export function observe(s: Signal, clock: number, prices: Record<string, number>): Observation | undefined {
  const w = s.watch;
  if (!w || clock < s.anchor || clock >= s.anchor + 90000 || prices[w.symbol] !== w.price) return;
  return {
    key: String(s.anchor),
    symbol: w.symbol,
    anchor: s.anchor,
    issued: clock,
    due: Math.ceil(clock / 60000) * 60000 + 900000,
    price: w.price,
    cost: w.cost,
    vs: w.vs,
    heldPrice: w.vs ? prices[w.vs] : undefined,
  };
}
export function settle(o: Observation, scan: Scan): Outcome | undefined {
  if (o.issued >= o.due || o.due > scan.anchor) return;
  const exit = scan.rows[o.symbol]?.find((r) => r.end === o.due)?.close;
  const old = o.vs && scan.rows[o.vs]?.find((r) => r.end === o.due)?.close;
  if (!exit || (o.vs && (!old || !o.heldPrice))) return;
  const gross = exit / o.price - 1,
    net = gross - o.cost;
  return {
    key: o.key,
    due: o.due,
    gross,
    net,
    relative: old && o.heldPrice ? net - (old / o.heldPrice - 1) : undefined,
  };
}
