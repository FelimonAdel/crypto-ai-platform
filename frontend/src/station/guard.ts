import Decimal from 'decimal.js';
import { decide, MIN_ACCURACY, type Risk, type Decision } from './engine';
import type { Account } from './ledger';
import type { Feed, Pair, Forecast } from './feed';

export type Insights = {
  calendar: {
    name: string;
    link: string;
    start: number;
    end: number;
    dateOnly: boolean;
    referenceAt?: number;
    source: string;
  }[];
  reports: {
    source: string;
    time: number;
    topic: string;
    kind: string;
    link: string;
    flag: string;
    tone?: 'positive' | 'negative' | 'neutral';
    toneAt?: number;
  }[];
  chains: Record<string, number>;
  council: {
    author: string;
    firm: string;
    topic: string;
    period: string;
    published: string;
    link: string;
    ar: string;
    en: string;
    stance: string;
    archived: boolean;
  }[];
};
export const blockedAssets = new Set(['USDT', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'AEUR', 'XUSD', 'PAXG']);
export function region(p?: Pair) {
  return (
    !!p &&
    ['USDC', 'EUR'].includes(p.quote) &&
    !blockedAssets.has(p.base) &&
    p.step > 0 &&
    p.min > 0 &&
    p.tick > 0 &&
    p.max > 0 &&
    p.market !== false
  );
}
export function eventShield(feed: Feed) {
  const now = feed.clock / 1000;
  return feed.research?.insights?.calendar.find((x) => x.start <= now + 7200 && x.end > now);
}
export function visibleForecast(f: Forecast, feed: Feed) {
  const now = feed.clock / 1000,
    r = feed.research,
    m = r?.models.find((x) => x.horizon === f.horizon);
  const max = f.horizon < 60 ? 300 : f.horizon <= 1440 ? 5400 : f.horizon <= 7200 ? 18000 : 86400;
  return !!(
    r &&
    m &&
    feed.ready &&
    now >= r.generated &&
    now - r.generated <= 5400 &&
    f.qualified &&
    !f.drift &&
    m.qualified &&
    !m.drift &&
    m.validation?.accuracy >= MIN_ACCURACY &&
    m.validation?.n >= 250 &&
    m.validation?.ece < 0.06 &&
    m.validation?.brier < 0.25 &&
    f.version === m.version &&
    f.anchor <= f.issued &&
    f.issued <= now &&
    f.due > now &&
    now - f.anchor <= max &&
    f.due === f.anchor + f.horizon * 60 &&
    f.lo <= f.hi &&
    f.lo > -1 &&
    f.price > 0 &&
    f.p >= 0 &&
    f.p <= 1 &&
    [f.estimate, f.hi, f.price].every(Number.isFinite)
  );
}
export function limits(r: Risk, protection: boolean) {
  return protection
    ? {
        ...r,
        budget: Math.min(r.budget, 0.25),
        limit: Math.min(r.limit, 15),
        drawdown: Math.min(r.drawdown, 5),
      }
    : r;
}

export type Scope = {
  quote: string;
  confirmed: Record<string, number>;
  protection: boolean;
  canTrade: boolean;
  dayLoss?: number;
  dailyLimit?: number;
};
export function personal(
  feed: Feed,
  book: Account,
  revision: string,
  risk: Risk,
  options: { storage: boolean; other: boolean; lastTrade: number },
  scope: Scope,
): Decision {
  const now = feed.clock / 1000;
  const allowed = (pair?: Pair) =>
    !!pair &&
    pair.quote === scope.quote &&
    region(pair) &&
    scope.confirmed[pair.symbol] > now &&
    scope.confirmed[pair.symbol] <= now + 86405;
  const riskNow = limits(risk, scope.protection);
  const candidates = feed.universe.filter(
    (p) => allowed(p) && Math.abs(feed.ticks[p.symbol]?.change_24h ?? 100) < (scope.protection ? 6 : 10),
  );
  const held = book.positions.map((p) => p.symbol);
  const result = decide({ ...feed, universe: candidates }, book, revision, riskNow, options);
  const hold = (reason: Decision['reason']): Decision => ({
    id: [revision, feed.clock, reason, scope.quote].join('-'),
    market: result.market,
    portfolio: revision,
    policy: result.policy,
    action: 'WAIT',
    reason,
    status: 'BLOCKED',
    symbol: held[0] ?? '',
    price: feed.prices[held[0]],
    issued: now,
    expires: now + 30,
    horizon: 1440,
    version: result.version,
  });
  if (!options.storage || !feed.ready || book.incomplete || result.reason === 'missing') return result;
  if (options.other) return hold('other');
  if (book.positions.some((p) => p.locked) || book.locked) return hold('locked');
  if (!scope.canTrade || !['EUR', 'USDC'].includes(scope.quote) || held.some((s) => !allowed(feed.pairs[s])))
    return hold('region');
  if (result.reason === 'capital') return result;
  if (!held.length && !Object.keys(scope.confirmed).some((s) => allowed(feed.pairs[s])))
    return hold('region');
  if (
    !feed.research ||
    !Number.isFinite(feed.research.generated) ||
    now < feed.research.generated ||
    now - feed.research.generated > 5400
  )
    return hold('stale');
  if (result.action === 'SELL' || result.action === 'REDUCE') return result;
  if (eventShield(feed)) return hold('event');
  if (scope.dayLoss != null && scope.dayLoss >= (scope.dailyLimit ?? 2) / 100) return hold('daily');
  if (result.action === 'BUY' || result.action === 'SWITCH') {
    const research = feed.research;
    if (
      !research ||
      !research.insights ||
      ['BLS CPI', 'BLS jobs', 'FOMC calendar'].some((k) => {
        const s = research.sources[k];
        return !s?.checked || !!s.error || now - s.checked > 43200 || s.checked > now;
      })
    )
      return hold('stale');
    if (!allowed(feed.pairs[result.symbol]) || (result.from && !allowed(feed.pairs[result.from])))
      return hold('region');
    if (
      research.insights.reports.some(
        (r) =>
          r.flag === 'risk' &&
          now >= r.time &&
          now - r.time < 86400 &&
          [feed.pairs[result.symbol].base, 'Market'].includes(r.topic),
      )
    )
      return hold('risk');
    if (
      scope.protection &&
      (!(result.p! >= 0.62) || result.profit! < 2 * result.loss! || feed.books[result.symbol].flow <= 0)
    )
      return hold('risk');
  }
  return result;
}

// Both entry and exit incur a fee and slippage. All amounts use the ledger quote.
export function simulate(
  cash: number,
  equity: number,
  entry: number,
  stopPct: number,
  upPct: number,
  r: Risk,
) {
  if (![cash, equity, entry, stopPct, upPct].every((n) => Number.isFinite(n) && n > 0) || stopPct >= 100)
    return;
  const one = new Decimal(1),
    slip = new Decimal(r.slip).div(100),
    fee = new Decimal(r.fee).div(100);
  const buy = one.plus(slip).times(one.plus(fee)),
    sell = one.minus(slip).times(one.minus(fee));
  const decline = one.minus(new Decimal(stopPct).div(100)),
    rise = one.plus(new Decimal(upPct).div(100));
  const unitLoss = buy.minus(decline.times(sell));
  const notional = Decimal.min(
    new Decimal(cash).div(buy),
    new Decimal(equity).times(r.limit).div(100),
    new Decimal(equity).times(r.budget).div(100).div(unitLoss),
  );
  const loss = notional.times(unitLoss),
    gain = notional.times(rise.times(sell).minus(buy));
  return {
    amount: notional.toNumber(),
    qty: notional.div(entry).toNumber(),
    loss: loss.toNumber(),
    gain: gain.toNumber(),
    risk: loss.div(equity).toNumber(),
    ratio: gain.div(loss).toNumber(),
    even: new Decimal(entry).times(buy).div(sell).toNumber(),
    buyFee: notional.times(one.plus(slip)).times(fee).toNumber(),
    sellFee: notional.times(rise).times(one.minus(slip)).times(fee).toNumber(),
    slippage: notional.times(one.plus(rise)).times(slip).toNumber(),
  };
}
export function fx(feed: Feed, q: string, amount: number | null) {
  if (amount == null || !feed.ready) return {};
  const rates = feed.research?.sources;
  const direct = (a: string, b: string) =>
    a === b ? 1 : feed.prices[a + b] || (feed.prices[b + a] ? 1 / feed.prices[b + a] : undefined);
  const eur = direct(q, 'EUR'),
    usdt = direct(q, 'USDT');
  const rate = (key: string) => {
    const x = rates?.[key],
      age = feed.clock / 1000 - (x?.time || 0);
    return x && !x.error && x.value && x.value > 0 && age >= 0 && age < 5 * 86400 ? x.value : undefined;
  };
  const usd = rate('ECB'),
    egp = rate('Frankfurter');
  return {
    EUR: eur && amount * eur,
    USDT: usdt && amount * usdt,
    USD: eur && usd && amount * eur * usd,
    EGP: eur && egp && amount * eur * egp,
  };
}
