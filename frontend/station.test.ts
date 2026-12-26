import assert from 'node:assert/strict';
import { test } from 'node:test';
import { post, empty, mark, swap, validateWallet, migrate } from './src/station/ledger';
import { decide, defaults, usableForecast } from './src/station/engine';
import { instruments, selectQuotes, micro } from './src/station/feed';
import { readQuote, mergeQuotes } from './src/live/quotes';
const now = Date.now(),
  ts = Math.floor(now / 1000);
const coin = 'BTCUSDT';
const cash = post(
  empty(),
  { kind: 'DEPOSIT', qty: 1000, price: 1, fee: 0, symbol: 'USDT', time: ts - 7000 },
  'USDT',
);
const op = { symbol: coin, price: 100, qty: 1, time: ts - 5000, fee: 1 };
const a = post(cash, { ...op, kind: 'BUY' }, 'USDT');
const b = post(a, { ...op, price: 120, kind: 'BUY' }, 'USDT');
const sell = { ...op, kind: 'SELL' as const, price: 150 };
test('weighted average, fees, partial sale, full sale and quote conservation', () => {
  assert.equal(b.cash, 778);
  const c = post(b, sell, 'USDT');
  assert.equal(c.realized, 38);
  assert.equal(c.cash, 927);
  assert.equal(c.positions[0].cost, 111);
  assert.equal(mark(c, { BTCUSDT: 150 }, 0).total, 77);
  assert.equal(mark(c, {}, 0).total, null);
  const end = post(c, sell, 'USDT');
  assert.equal(end.positions.length, 0);
  assert.equal(end.cash, 1076);
  assert.throws(() => post(end, sell, 'USDT'));
  assert.throws(() => post(a, sell, 'USDC'));
  assert.throws(() => post(a, { ...sell, price: NaN }, 'USDT'));
  assert.throws(() => post(a, { ...sell, kind: 'BUY', qty: 1000 }, 'USDT'));
  assert.throws(() => validateWallet({ ...migrate(), books: { USDT: { ...end, cash: 1100 } } }));
});
test('swap atomically charges both fees', () => {
  const next = swap(a, sell, 'SOLUSDT', 10, 1, 'USDT');
  assert.equal(next.cash, 899);
  assert.equal(next.positions[0].qty, 14.8);
  assert.equal(next.realized, 48);
});
const raw = { s: coin, o: '100', c: '100', l: '90', h: '120', E: now, q: '8000000' };
const q = readQuote(raw, 'BINANCE_WS', now)!;
const pair = { symbol: coin, base: 'BTC', quote: 'USDT', min: 5, step: 0.0001, max: 100, tick: 0.01 };
const depth = micro([['99.99', '1000']], [['100.01', '900']], [{ T: now, p: '100', q: '20', m: false }], now);
test('Spot discovery, stale, future, delisted and monotonic market data', () => {
  const row = {
    ...pair,
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    filters: [],
    status: 'TRADING',
    isSpotTradingAllowed: true,
  };
  const pairs = instruments([row, { ...row, quoteAsset: 'EUR', symbol: 'BTCEUR', status: 'BREAK' }]);
  assert.equal(Object.keys(pairs).length, 1);
  assert.ok(readQuote({ ...raw, s: 'ETHBTC' }, 'BINANCE_REST', now));
  assert.equal(readQuote({ ...raw, E: now + 60000 }, 'BINANCE_WS', now), null);
  const t = mergeQuotes({ BTCUSDT: q }, { BTCUSDT: { ...q, price: 20, exchangeMs: now - 5 } });
  assert.equal(selectQuotes(t, pairs, now)[coin], 100);
  assert.deepEqual(selectQuotes(t, pairs, now + 30001), {});
  assert.throws(() => micro([['110', '1']], [['105', '1']], [], now));
});
const f = {
  symbol: coin,
  anchor: ts - 600,
  due: ts - 600 + 86400,
  issued: ts - 300,
  estimate: 0.06,
  p: 0.65,
  price: 100,
  version: 3,
  horizon: 1440,
  qualified: true,
  features: { corr: 1, trend: 0.02, atr_pct: 0.006, rsi: 52 },
  lo: -0.02,
  hi: 0.08,
};
const feed = {
  clock: now,
  ready: true,
  ticks: { BTCUSDT: q },
  pairs: { BTCUSDT: pair },
  prices: { BTCUSDT: 100 },
  books: { BTCUSDT: depth },
  universe: [pair],
  research: {
    generated: ts - 100,
    forecasts: [f],
    sources: {},
    news: [],
    models: [{ version: 3, qualified: true, horizon: 1440, validation: { n: 400, brier: 0.22, ece: 0.04 } }],
  },
};
const opt = { storage: true, other: false, lastTrade: 0 };
const run = (input: any = feed, account = cash, settings = opt) =>
  decide(input, account, 'test', defaults, settings);
test('same snapshot and portfolio => one decision and identical targets', () => {
  const d = run();
  assert.equal(d.action, 'BUY');
  assert.deepEqual(d, run());
  assert.equal(d.price, mark(a, feed.prices, 0).rows[0].value);
  assert.ok(d.target! > d.entry! && d.stop! < d.entry! && d.loss! <= 5 && d.amount! <= 250);
  assert.equal(run(feed, a).action, 'HOLD');
  assert.equal(
    run({ ...feed, books: { BTCUSDT: { ...depth, ask: 92, bid: 91.99 } }, prices: { BTCUSDT: 92 } }, a)
      .action,
    'SELL',
  );
  assert.equal(run({ ...feed, ticks: { BTCUSDT: { ...q, change_24h: -11 } } }).action, 'STAY IN CASH');
  assert.equal(run({ ...feed, ticks: { BTCUSDT: { ...q, change_24h: -11 } } }, a).action, 'REDUCE');
});
test('safety vetoes and stale model', () => {
  for (const patch of [
    { ready: false },
    { research: undefined },
    { books: {} },
    { research: { ...feed.research, generated: ts - 9000 } },
    { books: { BTCUSDT: { ...depth, spread: 0.08 } } },
    { books: { BTCUSDT: { ...depth, shock: true } } },
  ])
    assert.equal(run({ ...feed, ...patch }).action, 'WAIT');
  for (const extra of [{ storage: false }, { other: true }, { lastTrade: ts - 12 }])
    assert.equal(run(feed, cash, { ...opt, ...extra }).action, 'WAIT');
  assert.equal(usableForecast(f as any, ts + 86400), false);
  assert.equal(run({ ...feed, prices: {} }, a).reason, 'missing');
});
test('switch requires a superior alternative net of both legs and sufficient depth', () => {
  const eth = { ...pair, symbol: 'ETHUSDT', base: 'ETH' };
  const candidate = { ...f, symbol: 'ETHUSDT', estimate: 0.09, hi: 0.1 };
  const x = {
    ...feed,
    ticks: { ...feed.ticks, ETHUSDT: { ...q, symbol: 'ETHUSDT' } },
    pairs: { ...feed.pairs, ETHUSDT: eth },
    prices: { ...feed.prices, ETHUSDT: 100 },
    books: { ...feed.books, ETHUSDT: depth },
    universe: [pair, eth],
    research: {
      ...feed.research,
      correlations: { anchor: f.anchor, hourly: { BTCUSDT: { ETHUSDT: 0.7 } } },
      forecasts: [{ ...f, estimate: 0 }, candidate],
    },
  };
  assert.equal(run(x, a).action, 'SWITCH');
  assert.equal(run(x, a).correlation, 0.7);
  assert.equal(run(x, a).sellQty, 1);
  assert.notEqual(run({ ...x, research: { ...x.research, correlations: undefined } }, a).action, 'SWITCH');
  assert.notEqual(
    run(
      { ...x, research: { ...x.research, correlations: { ...x.research.correlations, anchor: ts - 7000 } } },
      a,
    ).action,
    'SWITCH',
  );
  assert.equal(
    run({ ...x, research: { ...x.research, forecasts: [{ ...f, estimate: 0.1 }, candidate] } }, a).action,
    'HOLD',
  );
});

test('validated three-day deterioration can only veto an entry', () => {
  const long = { ...f, horizon: 4320, estimate: -0.02, p: 0.3, due: f.anchor + 3 * 86400 };
  const withContext = (qualified: boolean) =>
    run({ ...feed, research: { ...feed.research, forecasts: [f, { ...long, qualified }] } });
  assert.equal(withContext(true).action, 'WAIT');
  assert.equal(withContext(false).action, 'BUY');
});
