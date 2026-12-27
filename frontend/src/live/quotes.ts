import type { Ticker } from '../types';
import type { PriceEntry } from '../core/types';

export const REST_BASES = ['https://api.binance.com', 'https://data-api.binance.vision'];
const exchange = (v: unknown) => Number(v);

export function readQuote(
  raw: Record<string, unknown>,
  source: 'BINANCE_WS' | 'BINANCE_REST',
  now = Date.now(),
): Ticker | null {
  const symbol = String(raw.s ?? raw.symbol ?? '');
  const price = exchange(raw.c ?? raw.lastPrice);
  const open = exchange(raw.o ?? raw.openPrice);
  const high = exchange(raw.h ?? raw.highPrice);
  const low = exchange(raw.l ?? raw.lowPrice);
  const volume = exchange(raw.q ?? raw.quoteVolume);
  const ts = exchange(raw.E ?? raw.closeTime);
  if (
    !/^[\p{L}\p{N}]{2,34}$/u.test(symbol) ||
    ![price, open, high, low, volume, ts].every(Number.isFinite) ||
    price <= 0 ||
    open <= 0 ||
    low <= 0 ||
    high < price ||
    low > price ||
    volume <= 0 ||
    ts > now + 3_000 ||
    ts < now - 90_000
  )
    return null;
  return {
    symbol,
    price,
    high_24h: high,
    low_24h: low,
    change_24h: (price / open - 1) * 100,
    quote_volume: volume,
    exchangeMs: ts,
    receivedMs: now,
    source,
  };
}

export function mergeQuotes(previous: Record<string, Ticker>, updates: Record<string, Ticker>) {
  const next = { ...previous };
  for (const [symbol, quote] of Object.entries(updates)) {
    if ((quote.exchangeMs ?? 0) >= (previous[symbol]?.exchangeMs ?? 0)) next[symbol] = quote;
  }
  return next;
}

export function freshness(source: PriceEntry['source'], seconds: number): PriceEntry['freshness'] {
  if (seconds < -3) return 'UNKNOWN';
  if (source === 'BINANCE_WS' && seconds <= 12) return 'LIVE';
  if (source !== 'SNAPSHOT' && seconds <= 35) return 'FRESH';
  return 'STALE';
}

export function usable(p?: PriceEntry) {
  return (
    !!p &&
    (p.freshness === 'LIVE' || p.freshness === 'FRESH') &&
    freshness(p.source, Date.now() / 1000 - p.exchangeTs) !== 'STALE' &&
    p.status === 'OK'
  );
}

let preferred = REST_BASES[0];
let blockedUntil = 0;
const inflight = new Map<string, Promise<unknown>>();
async function getMarket(path: string) {
  for (const base of new Set([preferred, ...REST_BASES])) {
    if (Date.now() < blockedUntil) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), path.includes('ticker') ? 22000 : 14000);
    try {
      const r = await fetch(base + path, { signal: controller.signal, cache: 'no-store' });
      if ([418, 429].includes(r.status)) {
        blockedUntil = Date.now() + Math.max(60, Number(r.headers.get('Retry-After')) || 60) * 1000;
        break;
      }
      if (r.ok) {
        const data = await r.json();
        preferred = base;
        return data;
      }
    } catch {
      /* try the other public Binance Spot host */
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Binance Spot غير متاح حالياً');
}

export function binance<T>(path: string): Promise<T> {
  if (!inflight.has(path))
    inflight.set(
      path,
      getMarket(path).finally(() => inflight.delete(path)),
    );
  return inflight.get(path) as Promise<T>;
}
