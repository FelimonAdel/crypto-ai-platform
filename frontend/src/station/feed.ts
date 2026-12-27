import { useEffect, useMemo, useState } from 'react';
import { binance, readQuote, mergeQuotes } from '../live/quotes';
import type { Kline, Ticker } from '../types';
import { asset } from './ledger';
import { useMinute } from './minute';

export type Pair = {
  market?: boolean;
  minQty?: number;
  maxNotional?: number;
  symbol: string;
  base: string;
  quote: string;
  min: number;
  step: number;
  tick: number;
  max: number;
};
export type Book = {
  time: number;
  ask: number;
  bid: number;
  spread: number;
  bidSize: number;
  askSize: number;
  imbalance: number;
  flow: number;
  large: number;
  largest: number;
  shock: boolean;
};
export type Stats = {
  n: number;
  correct: number;
  accuracy: number;
  mae: number;
  brier: number;
  rmse: number;
  ece: number;
  baseline: number;
  precision: number | null;
  recall: number | null;
};
export type Forecast = {
  id: string;
  symbol: string;
  issued: number;
  anchor: number;
  due: number;
  horizon: number;
  price: number;
  version: number;
  p: number;
  estimate: number;
  lo: number;
  hi: number;
  qualified: boolean;
  features: Record<string, number>;
  regime: string;
  drift: number;
};
export type Research = {
  correlations?: { anchor: number; hourly: Record<string, Record<string, number>> };
  generated: number;
  schema: number;
  insights?: import('./guard').Insights;
  transfers?: { id: string; time: number; btc: number; height: number }[];
  issues: string[];
  universe: string[];
  forecasts: Forecast[];
  news: { source: string; title: string | null; link: string; risk: boolean; time: number }[];
  sources: Record<
    string,
    {
      time?: number;
      value?: number;
      checked?: number;
      url?: string;
      cadence?: number;
      error?: string;
      kind: string;
    }
  >;
  telegram?: { configured: boolean; sent?: boolean; kind?: string; sent_at?: number | null };
  models: {
    horizon: number;
    qualified: boolean;
    version: number;
    drift: boolean;
    validation: Stats;
    weight: number;
    accepted: boolean;
  }[];
  memory: {
    total: number;
    pending: number;
    overdue: number;
    stats: Stats;
    windows: Record<string, Stats>;
    groups: Record<string, Record<string, Stats>>;
    training: {
      id: number;
      stamp: number;
      horizon: number;
      weight: number;
      old?: Stats;
      selected: boolean;
      reason: string;
      candidate: Stats;
      rows: number;
    }[];
    recent: {
      symbol: string;
      horizon: number;
      due: number;
      price: number;
      predicted: number;
      actual: number;
      correct: boolean;
      up: boolean;
      diagnosis: string;
    }[];
  };
};
type RawPair = {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  isSpotTradingAllowed: boolean;
  status: string;
  orderTypes?: string[];
  filters: Record<string, string>[];
};
export function instruments(list: RawPair[]) {
  const out: Record<string, Pair> = {};
  for (const r of list) {
    if (
      r.status !== 'TRADING' ||
      !r.isSpotTradingAllowed ||
      !asset(r.symbol) ||
      r.symbol !== r.baseAsset + r.quoteAsset
    )
      continue;
    const f = Object.fromEntries(r.filters.map((i) => [i.filterType, i]));
    out[r.symbol] = {
      symbol: r.symbol,
      base: r.baseAsset,
      quote: r.quoteAsset,
      market: r.orderTypes?.includes('MARKET') ?? false,
      minQty: Math.max(Number(f.MARKET_LOT_SIZE?.minQty) || 0, Number(f.LOT_SIZE?.minQty) || 0),
      maxNotional: Number(f.NOTIONAL?.maxNotional) || Infinity,
      min: Number((f.NOTIONAL ?? f.MIN_NOTIONAL)?.minNotional),
      step: Math.max(Number(f.LOT_SIZE?.stepSize), Number(f.MARKET_LOT_SIZE?.stepSize) || 0),
      max: Math.min(Number(f.LOT_SIZE?.maxQty), Number(f.MARKET_LOT_SIZE?.maxQty) || Infinity),
      tick: Number(f.PRICE_FILTER?.tickSize),
    };
  }
  return out;
}
export function fresh(t: Ticker | undefined, now: number) {
  return (
    !!t &&
    Number.isFinite(t.price) &&
    t.price > 0 &&
    !!t.exchangeMs &&
    now - t.exchangeMs >= -2500 &&
    now - t.exchangeMs < 30000
  );
}
export function selectQuotes(all: Record<string, Ticker>, pairs: Record<string, Pair>, now: number) {
  const prices: Record<string, number> = {};
  for (const [s, t] of Object.entries(all)) if (pairs[s] && fresh(t, now)) prices[s] = t.price;
  return prices;
}
type Trade = { T: number; p: string; q: string; m: boolean };
export function micro(bids: string[][], asks: string[][], trades: Trade[], time: number, prior?: Book): Book {
  const bid = Number(bids[0]?.[0]),
    ask = Number(asks[0]?.[0]);
  if (
    !(ask >= bid && bid > 0) ||
    ![...asks, ...bids].every(([p, q]) => +p > 0 && +q > 0 && Number.isFinite(+p * +q))
  )
    throw Error('book');
  if (bids.some(([p], i) => i && +p > +bids[i - 1][0]) || asks.some(([p], i) => i && +p < +asks[i - 1][0]))
    throw Error('order');
  const size = (a: string[][]) => a.reduce((n, [p, q]) => n + Number(p) * Number(q), 0);
  const b = size(bids),
    a = size(asks);
  const valid = trades.filter(
    (r) =>
      Number.isFinite(+r.p * +r.q) &&
      +r.q > 0 &&
      +r.p > 0 &&
      typeof r.m === 'boolean' &&
      time - r.T < 120000 &&
      time - r.T >= -3000,
  );
  if (!valid.length) throw Error('no trades');
  const v = valid.map((r) => +r.p * +r.q);
  const sorted = [...v].sort((a, b) => a - b);
  const total = v.reduce((x, y) => x + y);
  return {
    time,
    ask,
    bid,
    spread: ask / bid - 1,
    bidSize: b,
    askSize: a,
    imbalance: (b - a) / (a + b),
    flow: v.reduce((n, x, i) => n + (valid[i].m ? -x : x), 0) / total,
    large: v.filter((x) => x >= Math.max(100000, sorted[Math.floor(v.length / 2)] * 20)).length,
    largest: Math.max(...v),
    shock: !!prior && time - prior.time < 60000 && a + b < (prior.askSize + prior.bidSize) * 0.35,
  };
}
export const isRiskAsset = (base: string) =>
  !/(USD|EUR|^(TRY|BRL|DAI|PAXG|XAUT|U|JPY|GBP|AUD|ZAR|MXN|PLN)$|BULL$|BEAR$|DOWN$|UP$)/.test(base);
const api = <T>(path: string) => binance<T>('/api/v3/' + path);
export function screen(
  pairs: Record<string, Pair>,
  prices: Record<string, number>,
  ticks: Record<string, Ticker>,
  quote = 'USDT',
) {
  return Object.values(pairs)
    .filter(
      (i) =>
        i.quote === quote &&
        isRiskAsset(i.base) &&
        prices[i.symbol] &&
        (ticks[i.symbol].quote_volume ?? 0) >= (quote === 'USDT' ? 5e6 : 1e6) &&
        Math.abs(ticks[i.symbol].change_24h ?? 99) < 12,
    )
    .sort((a, b) => (ticks[b.symbol].quote_volume ?? 0) - (ticks[a.symbol].quote_volume ?? 0));
}
export function monitored(
  held: string[],
  research: Research | undefined,
  clock: number,
  pairs: Record<string, Pair>,
) {
  const signals =
    research?.forecasts
      .filter((f) => f.horizon === 1440 && f.qualified && f.due > clock / 1000)
      .sort((a, b) => b.estimate - a.estimate)
      .slice(0, 8)
      .map((f) => f.symbol) ?? [];

  return [...new Set([...held, 'BTCUSDT', ...signals])].filter((s) => s && pairs[s]).slice(0, 16);
}
export function useMarket(focus: string, held: string, quote: string) {
  const [clock, setClock] = useState(Date.now);
  const [ticks, setTicks] = useState<Record<string, Ticker>>({});
  const [pairs, setPairs] = useState<Record<string, Pair>>({});
  const [books, setBooks] = useState<Record<string, Book>>({});
  const [research, setResearch] = useState<Research>();
  const [ws, setWs] = useState(0),
    [rest, setRest] = useState(0),
    [sync, setSync] = useState(0),
    [info, setInfo] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [changes, setChanges] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let done = false,
      offset = 0,
      retries = 0,
      wsTime = 0,
      started = 0,
      infoTime = 0,
      snapshotTime = 0,
      syncTime = 0,
      restTime = 0,
      busy = false;
    let socket: WebSocket | undefined,
      retry = 0;
    const now = () => Date.now() + offset;
    function ingest(rows: Record<string, unknown>[], via: 'BINANCE_WS' | 'BINANCE_REST') {
      if (done || !Array.isArray(rows)) return;
      const t = now(),
        next: Record<string, Ticker> = {};
      for (const row of rows) {
        const q = readQuote(row, via, t);
        if (q && fresh(q, t)) next[q.symbol] = q;
      }
      if (!Object.keys(next).length) return;
      if (via === 'BINANCE_WS') {
        wsTime = t;
        setWs(t);
        retries = 0;
      } else setRest(t);
      setTicks((v) => mergeQuotes(v, next));
    }
    const poll = async () => {
      if (done || busy || document.hidden || !navigator.onLine) return;
      busy = true;
      const tasks: Promise<unknown>[] = [];
      if (now() - syncTime > 120000) {
        syncTime = now();
        const sent = Date.now();
        tasks.push(
          api<{ serverTime: number }>('time')
            .then(({ serverTime }) => {
              const received = Date.now(),
                delta = serverTime - (received + sent) / 2;
              if (
                !done &&
                Number.isSafeInteger(serverTime) &&
                received - sent < 9000 &&
                Math.abs(delta) < 60000
              ) {
                offset = delta;
                setSync(now());
              } else syncTime = now() - 105000;
            })
            .catch(() => {
              syncTime = now() - 105000;
            }),
        );
      }
      if (now() - infoTime > 300000) {
        infoTime = now();
        tasks.push(
          api<{ symbols: RawPair[] }>(
            'exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false',
          )
            .then((r) => {
              const list = instruments(r.symbols);
              if (!list.BTCUSDT) throw Error('empty');
              if (!done) {
                setPairs(list);
                setInfo(now());
                try {
                  const before: string[] = JSON.parse(localStorage.getItem('felo.symbols') || '[]');
                  const prev = new Set(before);
                  const diff = before.length
                    ? [
                        ...Object.keys(list)
                          .filter((s) => !prev.has(s))
                          .map((s) => '＋ ' + s),
                        ...before.filter((s) => !list[s]).map((s) => '− ' + s),
                      ]
                    : [];
                  if (diff.length) setChanges(diff);
                  localStorage.setItem('felo.symbols', JSON.stringify(Object.keys(list)));
                } catch {
                  /* no persistent inventory */
                }
              }
            })
            .catch(() => {
              infoTime = now() - 275000;
            }),
        );
      }
      if (now() - snapshotTime > 180000) {
        snapshotTime = now();
        tasks.push(
          fetch(import.meta.env.BASE_URL + 'data/intelligence.json', {
            cache: 'no-store',
            signal: AbortSignal.timeout(12000),
          })
            .then((r) => r.json())
            .then((r: Research) => {
              if (
                !done &&
                r.schema === 1 &&
                r.memory &&
                Array.isArray(r.models) &&
                Array.isArray(r.forecasts) &&
                Array.isArray(r.news) &&
                r.sources &&
                r.generated > 0 &&
                r.generated <= now() / 1000 + 3 &&
                Array.isArray(r.issues) &&
                r.models.every((m) => m?.validation && m.horizon > 0) &&
                r.forecasts.every(
                  (x) => typeof x.symbol === 'string' && x.features && Number.isFinite(x.price),
                ) &&
                (!r.insights ||
                  (Array.isArray(r.insights.calendar) &&
                    Array.isArray(r.insights.reports) &&
                    Array.isArray(r.insights.council)))
              )
                setResearch((prev) => (prev && prev.generated > r.generated ? prev : r));
            })
            .catch(() => {
              snapshotTime = now() - 145000;
            }),
        );
      }
      if (now() - restTime > (now() - wsTime < 10000 ? 45000 : 14000)) {
        restTime = now();
        tasks.push(
          api<Record<string, unknown>[]>('ticker/24hr?type=MINI').then((rows) =>
            ingest(rows, 'BINANCE_REST'),
          ),
        );
      }
      await Promise.allSettled(tasks);
      busy = false;
    };
    function reconnect() {
      if (done) return;
      window.clearTimeout(retry);
      retry = window.setTimeout(connect, Math.min(60000, 1000 * 2 ** Math.min(6, retries++)));
    }
    function connect() {
      if (done) return;
      started = now();
      try {
        const host = retries % 2 ? 'stream.binance.com:443' : 'data-stream.binance.vision';
        const raw = new WebSocket('wss://' + host + '/stream?streams=!miniTicker@arr/btcusdt@miniTicker');
        socket = raw;
        raw.onmessage = (e) => {
          try {
            if (done || socket !== raw) return;
            const body = JSON.parse(e.data),
              data = body.data ?? body;
            if (data.e === 'serverShutdown') {
              raw.close();
              return;
            }
            ingest(Array.isArray(data) ? data : [data], 'BINANCE_WS');
          } catch {
            /* reject malformed messages */
          }
        };
        raw.onclose = () => {
          if (!done && socket === raw) {
            socket = undefined;
            setWs(0);
            wsTime = 0;
            restTime = Math.min(restTime, now() - 11000);
            void poll();
            reconnect();
          }
        };
        raw.onerror = () => raw.close();
      } catch {
        reconnect();
      }
    }
    const wake = () => {
      if (!document.hidden) {
        setOnline(navigator.onLine);
        setClock(now());
        restTime = 0;
        void poll();
      }
    };
    const offline = () => {
      setOnline(false);
      setWs(0);
      setRest(0);
      socket?.close();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    connect();
    void poll();
    const timer = setInterval(() => {
      setClock(now());
      if (socket && now() - Math.max(started, wsTime) > 15000) socket.close();
      void poll();
    }, 1000);
    return () => {
      done = true;
      window.clearTimeout(retry);
      clearInterval(timer);
      socket?.close();
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [attempt]);
  const streaming = online && clock >= ws - 2500 && clock - ws < 12000;
  const connected =
    online &&
    (streaming || (clock >= rest - 2500 && clock - rest < 30000)) &&
    clock >= info - 2500 &&
    clock - info < 600000;
  const prices = useMemo(
    () => (connected ? selectQuotes(ticks, pairs, clock) : {}),
    [connected, ticks, pairs, clock],
  );
  const ready = !!(connected && clock >= sync - 2500 && clock - sync < 300000 && prices.BTCUSDT);
  const universe = useMemo(() => screen(pairs, prices, ticks, quote), [pairs, prices, ticks, quote]);
  const { scan, busy } = useMinute(
    ready,
    clock,
    universe.map((x) => x.symbol),
    held,
  );
  const wanted = [
    ...new Set([
      ...monitored(
        held.split(','),
        research && {
          ...research,
          forecasts: research.forecasts.filter((x) => pairs[x.symbol]?.quote === quote),
        },
        clock,
        pairs,
      ),
      ...(scan?.check ?? []),
      focus,
    ]),
  ]
    .filter((x) => pairs[x])
    .join(',');
  useEffect(() => {
    if (!wanted || !connected) return;
    let done = false,
      running = false;
    async function run() {
      if (running || document.hidden) return;
      running = true;
      const list = wanted.split(',');
      for (let i = 0; i < list.length && !done; i += 3)
        await Promise.allSettled(
          list.slice(i, i + 3).map(async (s) => {
            const start = Date.now(),
              q = '?symbol=' + encodeURIComponent(s);
            const [book, trades] = await Promise.all([
              api<{ bids: string[][]; asks: string[][] }>('depth' + q + '&limit=20'),
              api<Trade[]>('aggTrades' + q + '&limit=100'),
            ]);
            if (!done && Date.now() - start < 10000) {
              const value = micro(book.bids, book.asks, trades, start);
              setBooks((old) => ({
                ...old,
                [s]: {
                  ...value,
                  shock:
                    !!old[s] &&
                    start - old[s].time < 60000 &&
                    value.bidSize + value.askSize < 0.35 * (old[s].bidSize + old[s].askSize),
                },
              }));
            }
          }),
        );
      running = false;
    }
    void run();
    const id = setInterval(run, 16000);
    return () => {
      done = true;
      clearInterval(id);
    };
  }, [wanted, connected]);
  return {
    scan,
    busy,
    ticks,
    prices,
    books,
    clock,
    pairs,
    connected,
    ready,
    streaming,
    research,
    changes,
    universe,
    ws,
    rest,
    info,
    sync,
    retry: () => setAttempt((x) => x + 1),
  };
}
export type Feed = ReturnType<typeof useMarket>;
export function useHistory(symbol: string, period: string) {
  const [result, set] = useState<{ key: string; bars: Kline[]; time: number }>();
  const key = symbol + '-' + period;
  useEffect(() => {
    let done = false;
    async function load() {
      try {
        const data = await api<(string | number)[][]>(
          'klines?symbol=' + encodeURIComponent(symbol) + '&interval=' + period + '&limit=260',
        );
        const bars = data
          .filter((r) => Number(r[6]) < Date.now())
          .map((r) => ({
            time: +r[0] / 1000,
            open: +r[1],
            high: +r[2],
            low: +r[3],
            close: +r[4],
            volume: +r[5],
          }));
        const step =
          Number.parseInt(period) * ({ m: 60, h: 3600, d: 86400, w: 604800 }[period.slice(-1)] || 0);
        if (
          !done &&
          bars.length > 1 &&
          bars.every(
            (b, i) =>
              Object.values(b).every(Number.isFinite) &&
              b.low > 0 &&
              b.high >= Math.max(b.open, b.close) &&
              b.low <= Math.min(b.open, b.close) &&
              (!i || b.time - bars[i - 1].time === step),
          )
        )
          set({ key, bars, time: Date.now() });
      } catch {
        /* keep last closed bars labelled by date */
      }
    }
    if (asset(symbol)) {
      void load();
      const id = setInterval(load, 60000);
      return () => {
        done = true;
        clearInterval(id);
      };
    }
  }, [key, period, symbol]);
  return result?.key === key ? result : undefined;
}
