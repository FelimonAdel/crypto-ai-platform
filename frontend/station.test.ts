import assert from 'node:assert/strict';
import { test } from 'node:test';
import { post, empty, mark, swap, validateWallet, migrate, replay, setTotal } from './src/station/ledger';
import { decide, defaults, usableForecast, marketGate, MIN_ACCURACY } from './src/station/engine';
import { instruments, selectQuotes, micro, type Stats } from './src/station/feed';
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
    models: [
      {
        version: 3,
        qualified: true,
        horizon: 1440,
        // A validated fixture: direction accuracy clears the 52% floor.
        validation: { n: 400, correct: 232, accuracy: 0.58, brier: 0.22, ece: 0.04 },
      },
    ],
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
    run(
      {
        ...feed,
        books: { BTCUSDT: { ...depth, ask: 92, bid: 91.99 } },
        prices: { BTCUSDT: 92 },
        ticks: { BTCUSDT: { ...q, price: 92 } },
      },
      a,
    ).action,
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
    run({ ...x, research: { ...x.research, forecasts: [{ ...f, estimate: 0.1, hi: 0.11 }, candidate] } }, a)
      .action,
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

import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAlert, deliver, recipient, api } from './alerts';
import { profile, parseProfile } from './src/station/alertProfile';
test('inconsistent tick, stale quote and delisting veto the central decision', () => {
  for (const patch of [
    { prices: { BTCUSDT: 101 } },
    { ticks: { BTCUSDT: { ...q, exchangeMs: now - 30000 } } },
    { pairs: {} },
  ])
    assert.equal(run({ ...feed, ...patch }).action, 'WAIT');
});
const personal = profile({ ...migrate(), books: { USDT: a } }, defaults, ts);
test('limited manual alert profile expires and excludes history', () => {
  const raw = JSON.stringify(personal);
  assert.equal(parseProfile(raw, ts).wallet.books.USDT.log.length, 0);
  assert.equal(personal.lastTrade, ts - 5000);
  assert.throws(() => parseProfile(raw, ts + 86400));
  assert.throws(() => parseProfile(raw, ts - 60));
  assert.throws(() => profile({ ...migrate(), books: { USDT: { ...a, sync: ts } } }, defaults, ts));
  assert.throws(() => parseProfile(raw.replace('"cash":899', '"cash":911'), ts));
});
test('same engine in Telegram and app. Never turn public research into portfolio advice', () => {
  const banner = buildAlert(feed as any);
  assert.ok(banner.body.includes('متابعة السوق'));
  assert.ok(!banner.body.includes('احتفظ بعملتك'));
  const liveAlert = buildAlert(feed as any, personal);
  assert.equal(liveAlert.until, run(feed, a).expires);
  assert.ok(liveAlert.body.includes('اتأكد من الزوج')); // A saved Telegram profile cannot confirm account eligibility.
  assert.ok(!liveAlert.body.includes(personal.wallet.revision));
  assert.throws(() => buildAlert(feed as any, { ...personal, captured: ts - 86401 }));
  assert.ok(!buildAlert({ ...feed, ready: false } as any, personal).body.includes('احتفظ بعملتك'));
});
test('Telegram refuses groups and other identities. /id requires a matching fresh private message', async () => {
  const m = {
    text: '/id',
    date: ts - 60,
    chat: { type: 'private', id: 12345 },
    from: { id: 12345, username: 'felo_private' },
  };
  const updates = async () => [{ message: m }];
  assert.equal((await recipient(updates, '@felo_private', ts))!.id, '12345');
  assert.equal(await recipient(updates, '@bad_name', ts), undefined);
  assert.equal(await recipient(updates, '@felo_private', ts + 7200), undefined);
  assert.equal(
    await recipient(async () => [{ message: { ...m, forward_origin: {} } }], '@felo_private', ts),
    undefined,
  );
  await assert.rejects(recipient(async () => ({ type: 'private', id: 66666 }), '12345', ts));
  await assert.rejects(recipient(async () => ({ type: 'group', id: 12345 }), '12345', ts));
  await assert.rejects(recipient(updates, '-12345', ts));
});
test('Telegram cache stores only fingerprint after confirmed delivery. Expiry, repeat and retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'felo-test-')),
    path = join(dir, 'cache');
  try {
    const note = { body: 'test-only', key: 'sensitive-field' },
      id = '12345',
      key = 'dummy-secret';
    let calls = 0;
    const ok = async (method: string, req: any) => {
      calls++;
      assert.equal(method, 'sendMessage');
      assert.equal(req.chat_id, id);
      assert.equal(req.protect_content, true);
      return { message_id: 1, chat: { type: 'private', id: 12345 } };
    };
    await assert.rejects(deliver(async () => ({}), id, note, key, path));
    await assert.rejects(deliver(ok, id, { ...note, until: ts - 1 }, key, path));
    assert.equal(existsSync(path), false);
    assert.equal(await deliver(ok, id, note, key, path, false, ts), 'accepted');
    assert.equal(await deliver(ok, id, note, key, path, false, ts + 1800), 'unchanged');
    assert.equal(calls, 1);
    const cached = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(Object.keys(cached), ['digest', 'at']);
    assert.match(cached.digest, /^[0-9a-f]{64}$/);
    assert.equal(await deliver(ok, id, { ...note, key: 'other' }, key, path, false, ts + 1810), 'accepted');
    assert.equal(calls, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('HTTP failures do not leak bot token, URL or server response', async () => {
  const fail = api('123456:' + 'x'.repeat(35), async (url) => {
    throw new Error(String(url));
  });
  await assert.rejects(fail('getMe', {}), { message: 'Telegram request failed' });
});

import { decode, momentum, ranking, pulse, observe, settle } from './src/station/pulse';
test('one-minute data rejects gaps, future closes, impossible taker amounts and chasing', () => {
  const raw = Array.from({ length: 61 }, (_, i) => [
    i * 60000,
    100,
    101,
    99,
    100,
    20,
    i * 60000 + 59999,
    2000,
    3,
    4,
    1250,
  ]);
  const rows = decode(raw, 61 * 60000);
  assert.equal(rows.length, 61);
  assert.throws(() => decode(raw, 60 * 60000));
  assert.throws(() => decode([...raw.slice(0, 32), ...raw.slice(33)], 61 * 60000));
  raw[5][10] = 2500;
  assert.throws(() => decode(raw, 61 * 60000));
  const x = momentum(coin, rows);
  const strong = { ...x, one: 0.001, three: 0.003, five: 0.004, fifteen: 0.007, volume: 2, draw: 0.0001 };
  assert.equal(ranking({ BTCUSDT: strong }).length, 1);
  for (const patch of [{ three: 0.08 }, { volume: 1 }, { buy: 0.4 }, { fifteen: 0.12 }, { one: -0.001 }])
    assert.equal(ranking({ BTCUSDT: { ...strong, ...patch } }).length, 0);
});
test('minute watch never overrides a trade, missing liquidity, reversal or stale feed', () => {
  const x = {
    symbol: coin,
    one: 0.001,
    three: 0.003,
    five: 0.004,
    fifteen: 0.007,
    volume: 2,
    draw: 0.0001,
    last: 100,
    buy: 0.6,
    prior: 99,
    noise: 0.001,
  };
  const scan = { anchor: now - 12000, size: 3, stats: { BTCUSDT: x, A: x, B: x }, rows: {}, check: [coin] };
  const emptyBook = empty();
  const res = pulse(feed as any, scan, emptyBook, defaults);
  assert.equal(res.watch!.symbol, coin);
  assert.equal(pulse(feed as any, scan, cash, defaults, run()).watch, undefined);
  assert.equal(pulse({ ...feed, books: {} } as any, scan, cash, defaults).watch, undefined);
  assert.equal(pulse({ ...feed, prices: { BTCUSDT: 98 } } as any, scan, cash, defaults).watch, undefined);
  assert.equal(pulse({ ...feed, clock: now + 90000 } as any, scan, cash, defaults).watch, undefined);
  assert.equal(pulse({ ...feed, ready: false } as any, scan, cash, defaults).watch, undefined);
  const note = observe(res, now, feed.prices)!;
  assert.equal(settle(note, scan), undefined);
  const row = { end: note.due, close: 101, high: 101, volume: 1234, buy: 650 };
  const next = {
    ...scan,
    anchor: note.due + 60000,
    rows: { BTCUSDT: [row, { ...row, close: 200, end: note.due + 60000 }] },
  };
  const result = settle(note, next)!;
  assert.ok(Math.abs(result.net - (0.01 - note.cost)) < 1e-10);
  assert.equal(settle({ ...note, due: note.due - 60000 }, next), undefined);
  assert.equal(settle({ ...note, vs: 'SOLUSDT', heldPrice: 5 }, next), undefined);
});
test('giveback warning needs a post-entry profit peak, pullback and sell pressure', () => {
  const x = {
    symbol: coin,
    one: -0.001,
    three: -0.003,
    five: -0.004,
    fifteen: 0.007,
    volume: 2,
    draw: 0.01,
    last: 102,
    buy: 0.41,
    prior: 104,
    noise: 0.001,
  };
  const row = { end: now - 30000, close: 102, high: 104, volume: 1234, buy: 440 };
  const scan = {
    anchor: now - 30000,
    size: 3,
    stats: { BTCUSDT: x, A: x, B: x },
    rows: { BTCUSDT: [row] },
    check: [],
  };
  const loss = { ...feed, prices: { BTCUSDT: 102 }, books: { BTCUSDT: { ...depth, flow: -0.25 } } };
  assert.equal(pulse(loss as any, scan, a, defaults).fading!.symbol, coin);
  assert.equal(pulse(feed as any, scan, a, defaults).fading, undefined);
  assert.equal(
    pulse(loss as any, scan, { ...a, positions: [{ ...a.positions[0], opened: ts - 60 }] }, defaults).fading,
    undefined,
  );
});
// --- ledger editing, undo-safe replay and direct total (added 2026-12-26) ---
test('replay rebuilds the ledger from its log in order', () => {
  const again = replay(b.log, 'USDT');
  assert.equal(again.cash, b.cash);
  assert.equal(again.funded, b.funded);
  assert.equal(again.realized, b.realized);
  assert.equal(again.positions.length, b.positions.length);
  assert.equal(again.positions[0].qty, b.positions[0].qty);
  assert.equal(again.positions[0].cost, b.positions[0].cost);
});

test('editing one row rebuilds balances instead of drifting', () => {
  const edited = b.log.map((e) => (e.kind === 'BUY' && e.price === 120 ? { ...e, price: 130 } : e));
  const next = replay(edited, 'USDT');
  assert.equal(next.positions[0].cost, 232);
  assert.equal(next.cash, 1000 - 101 - 131);
  assert.equal(next.cash + next.positions[0].cost, next.funded + next.realized);
  validateWallet({ revision: 'x', watch: [], books: { USDT: next } });
});

test('an edit that would put a trade before its funding is refused', () => {
  const bad = b.log.map((e) => (e.kind === 'BUY' ? { ...e, time: ts - 9000 } : e));
  assert.throws(() => replay(bad, 'USDT'));
});

test('setting the total posts one dated adjustment and keeps the balance', () => {
  const raised = setTotal(a, 1500, { BTCUSDT: 100 }, 'USDT', ts - 100);
  assert.equal(raised.cash + raised.positions[0].qty * 100, 1500);
  assert.equal(raised.funded, 1000 + (1500 - 999));
  assert.equal(raised.log[0].note, 'adjust');
  assert.equal(raised.log.length, a.log.length + 1);
  const lowered = setTotal(a, 950, { BTCUSDT: 100 }, 'USDT', ts - 90);
  assert.equal(lowered.cash + lowered.positions[0].qty * 100, 950);
  assert.equal(lowered.funded, 1000 + (950 - 999));
  assert.throws(() => setTotal(a, 10, { BTCUSDT: 100 }, 'USDT', ts - 80), /cash/);
  assert.throws(() => setTotal(a, 1200, {}, 'USDT', ts - 70), /price/);
});

test('drawdown is measured from the high-water mark, not from funding', () => {
  const flat = { ...a, peak: 1000 };
  assert.equal(mark(flat, { BTCUSDT: 100 }, 0).drawdown!.toFixed(4), '0.0010');
  assert.equal(mark(flat, { BTCUSDT: 90 }, 0).drawdown!.toFixed(4), '0.0110');
  assert.equal(mark({ ...flat, peak: 1100 }, { BTCUSDT: 100 }, 0).drawdown!.toFixed(4), '0.0918');
  assert.equal(mark({ ...flat, peak: 0 }, { BTCUSDT: 100 }, 0).drawdown, null);
});
// --- the 52% direction-accuracy floor must actually block buys (added 2026-12-26) ---
const validationAt = (accuracy: number, extra: Partial<Stats> = {}): Stats => ({
  n: 400,
  correct: Math.round(400 * accuracy),
  accuracy,
  mae: 0.004,
  rmse: 0.007,
  brier: 0.24,
  ece: 0.05,
  baseline: 0.25,
  precision: 0.5,
  recall: 0.5,
  ...extra,
});
const researchAt = (accuracy: number, extra: Partial<Stats> = {}) =>
  ({
    generated: ts - 60,
    schema: 1,
    issues: [],
    universe: [],
    forecasts: [],
    news: [],
    sources: {},
    models: [
      {
        horizon: 1440,
        qualified: true,
        drift: false,
        version: 6,
        weight: 0.5,
        accepted: true,
        validation: validationAt(accuracy, extra),
      },
    ],
    memory: {
      total: 0,
      pending: 0,
      overdue: 0,
      stats: {},
      windows: {},
      groups: {},
      training: [],
      recent: [],
    },
  }) as never;

test('a daily model below 52% direction accuracy blocks every buy', () => {
  const gate = (r: never) => marketGate({ research: r, ticks: {}, clock: ts * 1000, ready: true } as never);
  assert.equal(MIN_ACCURACY, 0.52);
  assert.equal(gate(researchAt(0.463)).invalid, 'model');
  assert.equal(gate(researchAt(0.52)).invalid, null);
  assert.equal(gate(researchAt(0.61)).invalid, null);
  assert.equal(gate(researchAt(0.61, { brier: 0.3 })).invalid, 'model');
  assert.equal(gate(researchAt(0.61, { n: 100 })).invalid, 'model');
  assert.equal(gate(researchAt(undefined as unknown as number)).invalid, 'model');
});

test('invalid model features and future anchors cannot approve entries', () => {
  for (const bad of [
    { p: NaN },
    { lo: -Infinity },
    { features: { ...f.features, rsi: 120 } },
    { features: { ...f.features, trend: NaN } },
    { anchor: ts + 1 },
  ])
    assert.equal(usableForecast({ ...f, ...bad }, ts), false);
});
test('cash-only total can reach zero without fabricating a loss', () => {
  const end = setTotal(cash, 0, {}, 'USDT');
  assert.equal(end.cash, 0);
  assert.equal(end.peak, 0);
  assert.equal(end.realized, 0);
  assert.throws(() => setTotal(a, 0, { BTCUSDT: 100 }, 'USDT'));
});

import { rebuild } from './src/station/ledger';
test('a pre-journal holding can be sold twice and either sale reversed after migration', () => {
  const opening = { ...b, log: [] };
  const first = post(opening, sell, 'USDT');
  const middle = post(first, { ...op, kind: 'BUY', symbol: 'SOLUSDT' }, 'USDT');
  const withdrawn = post(middle, { ...cash.log[0], kind: 'WITHDRAW', qty: 200 }, 'USDT');
  const second = post(withdrawn, { ...sell, price: 170 }, 'USDT');
  const end = post(second, { ...op, kind: 'BUY', symbol: 'ETHUSDT' }, 'USDT');
  assert.throws(() => rebuild(end, end.log.slice(1), 'USDT'), /history/);
  const next = rebuild(end, end.log.slice(0, -1), 'USDT', opening);
  assert.equal(next.cash, end.cash - 149);
  assert.equal(next.positions.find((p) => p.symbol === coin)?.qty, 1);
  assert.equal(next.log.length, 4);
  const saved = JSON.parse(JSON.stringify(next));
  assert.equal(rebuild(saved, saved.log.slice(1), 'USDT').cash, next.cash + 101);
  assert.throws(() => rebuild(end, [], 'USDT', { ...opening, cash: 3 }), /history/);
});

import { csv, fromCSV, restoreWallet, switchLedger } from './src/station/ledger';
import {
  personal as personalDecision,
  region,
  simulate,
  fx,
  visibleForecast,
  limits,
} from './src/station/guard';
import { verified } from './src/station/privateSync';
const ep = { ...pair, quote: 'USDC', symbol: 'BTCUSDC' };
const sample = () =>
  ({
    ...feed,
    pairs: { ...feed.pairs, BTCUSDC: ep },
    ticks: { ...feed.ticks, BTCUSDC: { ...q, symbol: 'BTCUSDC' } },
    prices: { ...feed.prices, BTCUSDC: 100 },
    books: { ...feed.books, BTCUSDC: depth },
    universe: [ep],
    research: {
      ...feed.research,
      forecasts: [{ ...f, symbol: 'BTCUSDC', id: 'case' }],
      sources: Object.fromEntries(['BLS CPI', 'BLS jobs', 'FOMC calendar'].map((k) => [k, { checked: ts }])),
      insights: { reports: [], calendar: [] },
    },
  }) as any;
const euros = post(empty(), { ...cash.log[0], symbol: 'USDC' }, 'USDC');
const eu = { quote: 'USDC', protection: false, canTrade: true, confirmed: { BTCUSDC: ts + 1800 } };
const decision = (snapshot = sample(), scope: Partial<typeof eu & { dayLoss: number }> = {}, book = euros) =>
  personalDecision(snapshot, book, 'book', defaults, opt, { ...eu, ...scope });
test('EEA pair confirmation is per symbol, expires and cannot overrule Spot status', () => {
  assert.equal(decision().action, 'BUY');
  assert.equal(decision(sample(), { canTrade: false }).reason, 'region');
  assert.equal(decision(sample(), { confirmed: { BTCUSDC: ts - 1 } }).reason, 'region');
  assert.equal(decision(sample(), { confirmed: { BTCUSDC: ts + 86410 } }).reason, 'region');
  assert.ok(!region(pair) && !region({ ...ep, base: 'USDT' }) && !region({ ...ep, market: false }));
  assert.equal(
    personalDecision(feed as any, cash, 'b', defaults, opt, { ...eu, quote: 'USDT' }).action,
    'WAIT',
  );
});
test('event window, loss budget, late calendar and project risk override an entry', () => {
  const snap = sample();
  assert.equal(decision(snap, { dayLoss: 0.02 }).reason, 'daily');
  snap.research.insights.calendar.push({ start: ts + 5000, end: ts + 8300 });
  assert.equal(decision(snap).reason, 'event');
  snap.research.insights.calendar = [];
  snap.research.sources['BLS CPI'].checked = ts - 45000;
  assert.equal(decision(snap).reason, 'stale');
  snap.research.sources['BLS CPI'].checked = ts;
  snap.research.insights.reports.push({ flag: 'risk', time: ts - 60, topic: 'BTC' });
  assert.equal(decision(snap).reason, 'risk');
});
test('risk exits pause with stale research or locked units', () => {
  const book = post(euros, { ...op, price: 120, kind: 'BUY', symbol: 'BTCUSDC' }, 'USDC');
  const snap = sample();
  assert.equal(decision(snap, {}, book).action, 'SELL');
  assert.equal(decision(snap, {}, { ...book, locked: 1 }).reason, 'locked');
  snap.research.generated = ts - 5600;
  assert.equal(decision(snap, {}, book).reason, 'stale');
  assert.equal(decision(snap, {}, book).action, 'WAIT');
});
test('forecast display rejects drift, low samples and expired ranges', () => {
  const snap = sample(),
    row = snap.research.forecasts[0];
  assert.ok(visibleForecast(row, snap));
  assert.ok(!visibleForecast({ ...row, drift: true }, snap));
  assert.ok(!visibleForecast({ ...row, due: ts - 1 }, snap));
  snap.research.models = [
    { ...feed.research.models[0], validation: { ...feed.research.models[0].validation, n: 20 } },
  ];
  assert.ok(!visibleForecast(row, snap));
});
test('zero-cost and two-leg break-even, loss sizing and protection mode', () => {
  const tight = limits(defaults, true);
  assert.ok(tight.limit <= 15 && tight.budget <= 0.25 && tight.drawdown <= 5);
  const x = simulate(150, 1000, 100, 2, 6, { ...tight, fee: 0.1, slip: 0.1 })!;
  assert.ok(Math.abs(x.even - 100 * (1.001 / 0.999) ** 2) < 1e-10);
  assert.ok(x.loss <= 2.5 && x.buyFee > 0 && x.sellFee > 0 && x.amount < 150);
  assert.equal(simulate(100, 100, 1, 1, 2, { ...tight, fee: 0, slip: 0 })?.even, 1);
  assert.equal(simulate(100, 100, 1, 100, 2, tight), undefined);
});
test('currency conversions use direct rates and omit missing and stale prices', () => {
  const snap = sample();
  snap.prices.EURUSDC = 1.2;
  snap.research.sources.ECB = { time: ts - 100, value: 1.18 };
  snap.research.sources.Frankfurter = { time: ts - 86400 * 6, value: 60 };
  assert.deepEqual(fx(snap, 'USDC', 120), { USD: 118, USDT: undefined, EGP: undefined, EUR: 100 });
  assert.deepEqual(fx({ ...snap, ready: false }, 'USDC', 120), {});
});
test('CSV replay, wrong quote and duplicate rejection, independent ledgers', () => {
  const book = post(b, sell, 'USDT'),
    text = csv(book, 'USDT');
  assert.equal(fromCSV(text, 'USDT').realized, 38);
  assert.throws(() => fromCSV(text, 'USDC'));
  assert.throws(() => fromCSV(text + '\n' + text.split('\n')[1], 'USDT'));
  const other = switchLedger({ ...migrate(), books: { USDT: book } }, 'extra', true);
  assert.equal(other.books.USDT.cash, 0);
  assert.equal(switchLedger(other, 'FELO').books.USDT.cash, book.cash);
  assert.throws(() => switchLedger(other, 'FELO', true));
});
test('tampered JSON journal, even with conserved totals, cannot replace wallet', () => {
  const wallet = { ...migrate(), books: { USDT: a } };
  restoreWallet(wallet);
  const copy = structuredClone(wallet);
  copy.books.USDT.log[0].price += 1;
  assert.throws(() => restoreWallet(copy));
});
test('private snapshots reject missing permissions, duplicates and stale balances', () => {
  const snapshot: any = {
    synced_at: ts,
    permissions: { checked: true, read_only_safe: true },
    orders: [],
    trades: [],
    balances: [
      { asset: 'BTC', free: '0.3', locked: '0.2' },
      { asset: 'USDC', free: '12', locked: '4' },
    ],
  };
  const book = verified(snapshot, ts);
  assert.equal(book.positions[0].qty, 0.5);
  assert.equal(book.positions[0].unknown, true);
  assert.equal(mark(book, { BTCUSDC: 100 }, 0).equity, 66);
  assert.equal(mark(book, { BTCUSDC: 100 }, 0).total, null);
  assert.equal(verified(snapshot, ts, { BTCUSDC: 50 }).positions[0].cost, 50);
  assert.throws(() => verified({ ...snapshot, permissions: {} }, ts));
  assert.throws(() => verified(snapshot, ts + 61));
  assert.throws(() => verified({ ...snapshot, balances: [...snapshot.balances, snapshot.balances[0]] }, ts));
});

import { changeSince } from './src/station/ledger';
test('observed ledger P&L excludes contributions and withdrawals', () => {
  const base = { equity: 1000, funded: 1000, time: ts - 7000 };
  const added = post(a, { ...cash.log[0], time: ts - 500, qty: 500 }, 'USDT');
  const removed = post(added, { ...cash.log[0], kind: 'WITHDRAW', time: ts - 300, qty: 200 }, 'USDT');
  assert.equal(changeSince(base, removed, mark(removed, { BTCUSDT: 110 }, 0).equity), 9);
  assert.equal(changeSince(undefined, removed, 1309), null);
  assert.equal(changeSince(base, removed, null), null);
  assert.throws(() => validateWallet({ ...migrate(), books: { USDT: { ...a, marks: [base, base] } } }));
});
