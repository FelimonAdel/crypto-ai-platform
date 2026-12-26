// Node-only runner. This module is never imported by the web app.
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { readQuote, binance } from './src/live/quotes';
import {
  instruments,
  selectQuotes,
  monitored,
  screen,
  micro,
  type Feed,
  type Research,
  type Book,
} from './src/station/feed';
import { collectMinute, pulse } from './src/station/pulse';
import { empty } from './src/station/ledger';
import { decide, marketGate, labels, why, defaults } from './src/station/engine';
import { parseProfile, type Profile } from './src/station/alertProfile';
import type { Ticker } from './src/types';

const home = 'https://felimonadel.github.io/crypto-ai-platform/';
type Alert = { key: string; body: string; until?: number };
const date = (n: number) => new Date(n * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
const now = () => Math.floor(Date.now() / 1000);
type Request = (method: string, data: Record<string, unknown>) => Promise<any>;
export function api(token: string, request = fetch): Request {
  if (!/^\d{5,15}:[\w-]{25,80}$/.test(token)) throw Error('token');
  return async (method, data) => {
    try {
      const response = await request('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      const r = await response.json();
      if (!response.ok || r.ok !== true || r.result == null) throw Error();
      return r.result;
    } catch {
      throw Error('Telegram request failed');
    } // never include response, request URL or private payload
  };
}
const privateId = (x: unknown) =>
  typeof x === 'string' && /^[1-9]\d{3,15}$/.test(x) && Number.isSafeInteger(+x);
export async function recipient(bot: Request, id: string, stamp: number) {
  if (privateId(id)) {
    const chat = await bot('getChat', { chat_id: id });
    if (chat.type !== 'private' || String(chat.id) !== id) throw Error('not private');
    return { id, setup: false };
  }
  // Help the owner find their number. No market or wallet details to a username.
  if (!/^@[a-zA-Z0-9_]{5,32}$/.test(id)) throw Error('configuration');
  const updates = await bot('getUpdates', { limit: 100, timeout: 0 });
  const matches = new Set<string>();
  for (const u of updates) {
    const m = u.message;
    if (
      m?.chat?.type === 'private' &&
      !m.from?.is_bot &&
      m.chat.id === m.from?.id &&
      privateId(String(m.chat.id)) &&
      ('@' + m.from.username).toLowerCase() === id.toLowerCase() &&
      m.text === '/id' &&
      m.date <= stamp &&
      stamp - m.date < 7200 &&
      !m.forward_origin
    )
      matches.add(String(m.chat.id));
  }
  if (matches.size !== 1) return;
  return { id: [...matches][0], setup: true };
}
export async function deliver(
  bot: Request,
  id: string,
  a: Alert,
  token: string,
  path: string,
  force = false,
  stamp = now(),
) {
  if (!privateId(id) || !a.body.trim() || a.body.length > 3400 || (a.until != null && a.until <= stamp + 3))
    throw Error('unsafe alert');
  const digest = createHmac('sha256', token)
    .update(id + '|' + a.key)
    .digest('hex');
  if (!force && existsSync(path)) {
    const prev = JSON.parse(readFileSync(path, 'utf8'));
    if (
      prev.digest === digest &&
      prev.at <= stamp &&
      stamp - prev.at < (a.key === 'id' || a.key === 'invalid' ? 86400 : 7200)
    )
      return 'unchanged';
  }
  const result = await bot('sendMessage', {
    chat_id: id,
    protect_content: true,
    link_preview_options: { is_disabled: true },
    text: ['FELO • Binance Spot', a.body, date(stamp), home].join('\n'),
  });
  if (
    result?.chat?.type !== 'private' ||
    String(result.chat.id) !== id ||
    !Number.isInteger(result.message_id)
  )
    throw Error('unconfirmed');
  writeFileSync(path + '.tmp', JSON.stringify({ digest, at: stamp }), { mode: 0o600 });
  renameSync(path + '.tmp', path);
  return 'accepted';
}
export async function live(r: Research, profile?: Profile): Promise<Feed> {
  const get = (s: string) => binance<any>('/api/v3/' + s);
  const info = await get('exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false');
  const pairs = instruments(info.symbols);
  const books: Record<string, Book> = {};
  const held = profile?.wallet.books.USDT.positions.map((x) => x.symbol) || [];
  const first = await get('ticker/24hr?type=MINI');
  const initial: Record<string, Ticker> = {};
  for (const row of first) {
    const q = readQuote(row, 'BINANCE_REST');
    if (q) initial[q.symbol] = q;
  }
  const time = Date.now();
  const universe = screen(pairs, selectQuotes(initial, pairs, time), initial);
  const scan = await collectMinute(
    [...held, ...universe.map((x) => x.symbol)],
    Math.floor((time - 1700) / 60000) * 60000,
  );
  const wanted = [
    ...new Set([...(profile ? monitored(held, r, Date.now(), pairs) : ['BTCUSDT']), ...scan.check]),
  ];
  for (let i = 0; i < wanted.length; i += 3) {
    await Promise.allSettled(
      wanted.slice(i, i + 3).map(async (s) => {
        const t = Date.now(),
          q = '?symbol=' + encodeURIComponent(s);
        const [b, trades] = await Promise.all([
          get('depth' + q + '&limit=20'),
          get('aggTrades' + q + '&limit=100'),
        ]);
        if (Date.now() - t < 10000) books[s] = micro(b.bids, b.asks, trades, t);
      }),
    );
  }
  const data = await get('ticker/24hr?type=MINI');
  const before = Date.now(),
    server = await get('time'),
    clock = Date.now();
  if (
    !Number.isSafeInteger(server.serverTime) ||
    Math.abs(server.serverTime - clock) > 2500 ||
    clock - before > 4000
  )
    throw Error('clock');
  const ticks: Record<string, Ticker> = {};
  for (const row of data) {
    const q = readQuote(row, 'BINANCE_REST', clock);
    if (q) ticks[q.symbol] = q;
  }
  const prices = selectQuotes(ticks, pairs, clock);
  return {
    ticks,
    prices,
    books,
    clock,
    pairs,
    scan,
    busy: false,
    research: r,
    universe: screen(pairs, prices, ticks),
    ready: !!prices.BTCUSDT,
    connected: !!prices.BTCUSDT,
    streaming: false,
    changes: [],
    ws: 0,
    rest: clock,
    info: clock,
    sync: clock,
    retry: () => {},
  };
}
export function buildAlert(feed: Feed, p?: Profile): Alert {
  const r = feed.research!,
    ts = feed.clock / 1000,
    gate = marketGate(feed);
  if (!feed.ready) return { key: 'offline', body: why.offline[0] };
  const btc = feed.ticks.BTCUSDT;
  const event = r.news.find((n) => n.risk && ts >= n.time && ts - n.time < 7200);
  const transfer = r.transfers?.find((x) => x.time <= ts && ts - x.time < 3600 && Math.abs(x.btc) >= 100);
  const large = feed.books.BTCUSDT?.largest >= 1000000 && feed.clock - feed.books.BTCUSDT.time < 27000;
  const tag = gate.crash
    ? 'هبوط بيتكوين ٦٪ أو أكتر خلال ٢٤ ساعة.'
    : gate.event
      ? 'خبر محتمل يستحق المراجعة.'
      : gate.stressed
        ? 'مخاطرة سوق مرتفعة.'
        : '';
  const more = [
    tag,
    transfer ? 'تغيّر كبير في رصيد عناوين بيتكوين المراقَبة. اتجاه التداول مجهول.' : '',
    large ? 'صفقة بيتكوين مجمعة كبيرة. هوية صاحبها غير معروفة.' : '',
  ].filter(Boolean);
  const context = [tag, event?.time, transfer?.id, !!large];
  const account = p?.wallet.books.USDT ?? empty();
  const d = p
    ? decide(feed, account, p.wallet.revision, p.risk, {
        storage: true,
        other: false,
        lastTrade: p.lastTrade,
      })
    : undefined;
  const fast = pulse(feed, feed.scan, account, p?.risk ?? defaults, d);
  const w = fast.watch;
  if (fast.fading) {
    more.unshift(
      fast.fading.symbol +
        ' • ضغط بيع وتراجع ' +
        (fast.fading.drop * 100).toFixed(2) +
        '% من القمة الأخيرة. راجع المركز.',
    );
    context.push(fast.fading.symbol);
  }
  if (w) {
    more.push(
      'رادار الدقيقة • للمراقبة فقط ' + w.symbol + ' عند ' + w.price + ' USDT',
      'تغير ٥ دقائق +' +
        (100 * w.five).toFixed(2) +
        '% • الحجم ×' +
        w.volume.toFixed(2) +
        ' • شراء ' +
        (100 * w.buy).toFixed(0) +
        '%',
      'تكلفة تقديرية ' + (100 * w.cost).toFixed(2) + '% • الحركة دي حصلت بالفعل. راجع السعر الحي.',
    );
    context.push(w.symbol);
  }

  const price =
    'BTC/USDT · ' + btc.price.toLocaleString('en-US', { maximumSignificantDigits: 9 }) + ' · وقت الفحص';
  if (!p) {
    const state = gate.invalid || 'checked';
    const msg = gate.invalid
      ? why[gate.invalid][0]
      : 'التحليل اليومي اجتاز فحص النموذج. افتح المنصة لمراجعة قرار محفظتك.';
    return {
      key: JSON.stringify(['public', state, ...context]),
      until: w ? (fast.anchor + 90000) / 1000 : undefined,
      body: ['متابعة السوق العامة • من غير بيانات محفظة', price, ...more, msg].join('\n'),
    };
  }
  if (ts - p.captured >= 86400 || p.captured > ts + 2) throw Error('expired');
  if (!d) throw Error('missing decision');
  const near = account.positions.find(
    (x) =>
      feed.prices[x.symbol] &&
      feed.prices[x.symbol] * x.qty * (1 - (p.risk.fee + p.risk.slip) / 100) <=
        x.cost * (1 - p.risk.stop * 0.008),
  );
  const detail = [labels[d.action][0], d.from, d.from ? '→' : '', d.symbol].filter(Boolean).join(' ');
  const body = [
    'تقييم لحظة الفحص • نسخة محفظة من ' + date(p.captured),
    detail,
    why[d.reason][0],
    near ? 'قرب حد الخسارة أو عدّاه · ' + near.symbol : '',
    ...more,
    'ينتهي ' + date(d.expires) + ' • راجع القرار الحي قبل أي تصرف. حدّث النسخة بعد أي عملية.',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    key: JSON.stringify([
      'wallet',
      p.wallet.revision,
      d.action,
      d.reason,
      d.symbol,
      d.from,
      near?.symbol,
      ...context,
    ]),
    body,
    until: Math.min(d.expires, w ? (fast.anchor + 90000) / 1000 : Infinity),
  };
}
export async function snapshot(path?: string) {
  const data = path
    ? JSON.parse(readFileSync(path, 'utf8'))
    : await (
        await fetch(home + 'data/intelligence.json', {
          cache: 'no-store',
          signal: AbortSignal.timeout(14000),
        })
      ).json();
  if (
    data.schema !== 1 ||
    !Array.isArray(data.models) ||
    !Array.isArray(data.forecasts) ||
    !Array.isArray(data.news) ||
    !data.sources
  )
    throw Error('unavailable');
  return data as Research;
}
export async function run() {
  const env = process.env,
    token = env.TELEGRAM_BOT_TOKEN?.trim(),
    chat = env.TELEGRAM_CHAT_ID?.trim();
  if (!token && !chat) return 'disabled • missing Telegram secrets';
  if (!token || !chat) return token ? 'missing TELEGRAM_CHAT_ID' : 'missing TELEGRAM_BOT_TOKEN';
  const bot = api(token);
  const me = await bot('getMe', {});
  if (!me.is_bot || me.username?.toLowerCase() !== 'feloza_signals_bot') throw Error('wrong bot');
  const target = await recipient(bot, chat, now());
  if (!target) return 'waiting for private /id';
  const path = env.FELO_STATE_PATH || '.felo-telegram-state';
  if (target.setup)
    return deliver(
      bot,
      target.id,
      {
        key: 'id',
        body: 'رقم محادثتك الخاصة هو ' + target.id + '\nحط الرقم ده بدل اسم المستخدم في TELEGRAM_CHAT_ID.',
      },
      token,
      path,
    );
  const force = env.FELO_TEST === 'true';
  let a: Alert;
  let p: Profile | undefined;
  if (env.FELO_ALERT_WALLET || env.FELO_LOCAL_PROFILE) {
    try {
      p = parseProfile(env.FELO_ALERT_WALLET || readFileSync(env.FELO_LOCAL_PROFILE!, 'utf8'), now());
    } catch {
      return deliver(
        bot,
        target.id,
        {
          key: 'invalid',
          body: 'نسخة تنبيهات المحفظة منتهية أو غير سليمة. حدّثها من الإعدادات. التقييم الشخصي متوقف.',
        },
        token,
        path,
        force,
      );
    }
  }
  try {
    if (env.FELO_DEPLOY_FAILED === 'true') throw Error('deployment');
    const r = await snapshot(env.FELO_RESEARCH);
    const feed = await live(r, p);
    a = buildAlert(feed, p);
  } catch {
    a = {
      key: 'unavailable',
      body: 'فحص بيانات السوق أو تحديث المنصة متعذّر. التقييم متوقف لحد ما ترجع البيانات.',
    };
  }
  if (force) a.body = 'اختبار اتصال تليجرام\n' + a.body;
  return deliver(bot, target.id, a, token, path, force);
}
