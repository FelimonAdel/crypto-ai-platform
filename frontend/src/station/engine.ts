import type { Feed, Forecast, Book, Pair } from './feed';
import { mark, type Account } from './ledger';
export type Risk = {
  fee: number;
  slip: number;
  budget: number;
  limit: number;
  stop: number;
  drawdown: number;
};
export const defaults: Risk = { fee: 0.1, slip: 0.05, budget: 0.5, limit: 25, stop: 6, drawdown: 10 };
/** A buy needs a daily model whose settled direction accuracy beats this floor. */
export const MIN_ACCURACY = 0.52;
export type Action = 'WAIT' | 'STAY IN CASH' | 'HOLD' | 'SELL' | 'REDUCE' | 'BUY' | 'SWITCH';
export const why = {
  region: [
    'اتأكد من الزوج في حسابك على Binance Spot وسجّله في الإعدادات. في إيطاليا بنراجع أزواج USDC وEUR بس.',
    'Confirm an available USDC or EUR pair in your Italian Spot account, then add it in Settings.',
  ],
  event: [
    'في حدث اقتصادي مهم قريب أو شغّال دلوقتي. استنى لحد ما التقلبات تهدى.',
    'High-impact economic event. Wait until volatility settles.',
  ],
  daily: [
    'وصلت لحد الخسارة اليومية المرصودة. وقف دخول جديد وراجع المخاطرة.',
    'Observed daily loss limit reached. Pause entries.',
  ],
  locked: ['جزء من الرصيد محجوز. راجع الأوامر المفتوحة الأول.', 'Funds are locked. Check open orders first.'],
  offline: [
    'الاتصال أو توقيت Binance مش مؤكّد. وقفت التوصية لحد ما توصل أسعار حديثة.',
    'Waiting for fresh Binance prices and clock sync.',
  ],
  storage: ['في مشكلة في حفظ السجل. القرار متوقف لحماية بياناتك.', 'Storage error. Decisions paused.'],
  missing: [
    'في مركز سعره أو تكلفته مش متأكدين منها. راجع المحفظة الأول.',
    'Check missing prices or cost basis in your wallet.',
  ],
  risk: [
    'السوق تحت ضغط أو في تنبيه مخاطر. بلاش تزود التعرض دلوقتي.',
    'Market or event risk. Avoid additional exposure.',
  ],
  capital: [
    'سجّل السيولة المتاحة أو مشترياتك عشان أحسب القرار على فلوسك.',
    'Record your cash or holdings to size a decision.',
  ],
  book: [
    'بيانات السيولة أو حجم الصفقة مش كفاية لتقدير تكلفة الخروج.',
    'Insufficient depth or order size for a reliable exit estimate.',
  ],
  stop: [
    'السعر وصل لحد الخسارة اللي حددته. راجع سعر البيع المتاح قبل أي تنفيذ.',
    'Your loss threshold was reached. Check the bid before acting.',
  ],
  trim: [
    'حجم المركز أو تراجع المحفظة عدى الحد المحدد.',
    'Position size or portfolio drawdown exceeded your limit.',
  ],
  model: [
    'توقع اليوم ماعدّاش اختبار الدقة (٥٢٪) والتكلفة. مفيش دليل كفاية يبرر الشراء.',
    'The daily model did not clear the 52% accuracy floor and cost checks.',
  ],
  stale: [
    'آخر تحليل يومي مش حديث كفاية. السعر لوحده مش سبب للدخول.',
    'Daily research unavailable or stale. Price alone is insufficient.',
  ],
  held: [
    'المركز جوّه حدود المخاطرة، ومفيش بديل مؤهل يغطي تكلفة التغيير.',
    'Within risk limits. No validated alternative covers switching costs.',
  ],
  costs: ['بعد الرسوم والمخاطرة، مفيش فرصة اجتازت كل الشروط.', 'No candidate clears fees and risk limits.'],
  entry: [
    'التوقع اتراجع على بيانات منفصلة، والعائد المتوقع يغطي التكلفة وحد المخاطرة.',
    'Out-of-sample checks passed and expected return covers cost and risk.',
  ],
  rotation: [
    'تفوق البديل غطّى مصاريف الخروج والدخول ومخاطر الارتباط.',
    'Alternative clears both trades, correlation and risk costs.',
  ],
  cooldown: [
    'تغيير قريب في القرار أو المحفظة. مستني تأكيد أقوى قبل أي دخول جديد.',
    'Recent decision or trade. Waiting before taking new risk.',
  ],
  other: [
    'عندك أكتر من دفتر ممول. القرار متوقف عشان مانجمعش عملات تسعير مختلفة.',
    'Multiple funded quotes. Risk sizing is paused to avoid mixing ledgers.',
  ],
};
export type Reason = keyof typeof why;
export type Decision = {
  id: string;
  policy: string;
  correlation?: number;
  sellQty?: number;
  market: string;
  portfolio: string;
  version: number | null;
  issued: number;
  expires: number;
  horizon: number;
  status: 'ACTIVE' | 'BLOCKED';
  action: Action;
  reason: Reason;
  symbol: string;
  from?: string;
  price?: number;
  entry?: number;
  target?: number;
  stop?: number;
  amount?: number;
  qty?: number;
  profit?: number;
  loss?: number;
  p?: number;
  edge?: number;
  cost?: number;
  source?: string;
};
export function riskValid(r: Risk) {
  return (
    (Object.keys(defaults) as (keyof Risk)[]).every((k) => Number.isFinite(r[k])) &&
    r.fee >= 0 &&
    r.fee <= 2 &&
    r.slip >= 0 &&
    r.slip <= 3 &&
    r.limit >= 1 &&
    r.limit <= 100 &&
    r.stop >= 1 &&
    r.stop <= 30 &&
    r.drawdown >= 1 &&
    r.drawdown <= 50 &&
    r.budget >= 0.05 &&
    r.budget <= 2
  );
}
export function bookOK(b: Book | undefined, price: number, now: number) {
  return (
    !!b &&
    now - b.time < 27000 &&
    now >= b.time - 3000 &&
    b.bid > 0 &&
    b.ask >= b.bid &&
    b.spread >= 0 &&
    b.spread < 0.002 &&
    b.ask / b.bid - 1 < 0.002 &&
    [b.askSize, b.bidSize, b.flow, b.imbalance].every(Number.isFinite) &&
    Math.abs((b.bid + b.ask) / 2 / price - 1) < 0.003 &&
    b.askSize > 0 &&
    b.bidSize > 0 &&
    !b.shock
  );
}
import Decimal from 'decimal.js';
const stepDown = (n: number, s: number) =>
  s > 0 && Number.isFinite(n) ? new Decimal(n).div(s).floor().times(s).toNumber() : 0;
export function size(
  pair: Pair,
  b: Book,
  r: Risk,
  cash: number,
  equity: number,
  room: number,
  stop: number,
  target: number,
) {
  const rate = (r.fee + r.slip) / 100;
  const cost = b.ask * rate + b.ask * b.spread;
  const perUnit = b.ask + cost - stop * (1 - rate);
  const gain = target * (1 - rate) - b.ask - cost;
  if (!(stop > 0 && stop < b.bid && gain > 1.5 * perUnit && pair.step > 0 && pair.tick > 0 && pair.min > 0))
    return;
  const max = Math.min(cash / (1 + rate), (equity * r.limit) / 100, room, b.askSize * 0.02, b.bidSize * 0.02);
  const qty = stepDown(Math.min(max / b.ask, (equity * r.budget) / 100 / perUnit, pair.max), pair.step);
  const amount = qty * b.ask;
  if (!(
    amount >= pair.min &&
    qty * stop >= pair.min &&
    amount <= cash &&
    qty >= (pair.minQty ?? 0) &&
    amount <= (pair.maxNotional ?? Infinity) &&
    qty > 0 &&
    Number.isFinite(amount)
  ))
    return;
  return { qty, amount, loss: qty * perUnit, profit: qty * gain };
}
export function usableForecast(f: Forecast, now: number) {
  return (
    f.qualified &&
    !f.drift &&
    f.horizon === 1440 &&
    f.due === f.anchor + 86400 &&
    f.anchor <= f.issued &&
    f.issued <= now &&
    now - f.anchor <= 5400 &&
    now < f.due &&
    [f.price, f.p, f.lo, f.hi, f.features?.trend, f.features?.rsi, f.features?.atr_pct].every(
      Number.isFinite,
    ) &&
    f.price > 0 &&
    f.p >= 0 &&
    f.p <= 1 &&
    Number.isFinite(f.estimate) &&
    f.features.rsi >= 0 &&
    f.features.rsi <= 100 &&
    f.lo > -1 &&
    f.lo <= f.estimate &&
    f.estimate <= f.hi &&
    Number.isFinite(f.features?.corr)
  );
}
export const labels = {
  WAIT: ['استنى دلوقتي', 'Wait for now'],
  BUY: ['فرصة شراء للدراسة', 'Review entry'],
  SELL: ['راجع الخروج', 'Review exit'],
  HOLD: ['احتفظ بعملتك', 'Hold'],
  REDUCE: ['قلّل المركز', 'Reduce'],
  SWITCH: ['ادرس التحويل', 'Review rotation'],
  'STAY IN CASH': ['خلّيك في السيولة', 'Stay in cash'],
};

export function marketGate({
  research,
  ticks,
  clock,
  ready,
}: Pick<Feed, 'research' | 'ticks' | 'clock' | 'ready'>) {
  const now = clock / 1000;
  const model = research?.models.find((m) => m.horizon === 1440);
  const mood = research?.sources['Alternative.me'],
    supply = research?.sources.DefiLlama;
  const event = research?.news.some((n) => n.risk && now >= n.time && now - n.time < 7200);
  const crash = (ticks.BTCUSDT?.change_24h ?? -100) <= -6;
  const stressed =
    crash ||
    event ||
    (mood?.time && now >= mood.time && now - mood.time < 129600 && (mood.value ?? 100) < 10) ||
    (supply?.time && now >= supply.time && now - supply.time < 172800 && (supply.value ?? 0) < -3);

  const invalid: 'offline' | 'stale' | 'model' | null = !ready
    ? 'offline'
    : !research ||
        !model ||
        !Number.isFinite(research.generated) ||
        now - research.generated > 5400 ||
        now < research.generated
      ? 'stale'
      : !model.qualified ||
          model.drift ||
          !(model.validation?.accuracy >= MIN_ACCURACY) ||
          !(model.validation?.brier < 0.25 && model.validation?.ece < 0.06 && model.validation?.n >= 250)
        ? 'model'
        : null;
  return { crash, stressed: !!stressed, invalid, event };
}
export function decide(
  feed: Feed,
  book: Account,
  revision: string,
  r: Risk,
  opt: { storage: boolean; other: boolean; lastTrade: number },
) {
  const { clock, prices, ticks, books, research, pairs } = feed;
  const now = clock / 1000;
  const val = mark(book, prices, (r.fee + r.slip) / 100);
  const rows = val.rows.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const main = rows[0]?.symbol ?? '';
  const model = research?.models.find((m) => m.horizon === 1440);
  const make = (action: Action, reason: Reason, symbol = main, detail: Partial<Decision> = {}): Decision => {
    const ts = ticks[symbol || 'BTCUSDT']?.exchangeMs ?? 0;
    const market = [
      research?.generated ?? 0,
      ts,
      ticks.BTCUSDT?.exchangeMs ?? 0,
      books[symbol]?.time ?? 0,
      clock,
    ].join('.');
    const blocked = ['offline', 'storage', 'missing', 'other', 'book', 'stale'].includes(reason);
    const policy = Object.values(r).join('.');
    return {
      id: [revision, market, action, reason, symbol, policy, detail.source ?? '', detail.amount ?? ''].join(
        '-',
      ),
      policy,
      market,
      portfolio: revision,
      issued: now,
      expires: blocked
        ? now + 30
        : Math.min(
            now + 30,
            ...[symbol, detail.from, 'BTCUSDT']
              .filter(Boolean)
              .map((s) => (ticks[s!]?.exchangeMs ?? clock) / 1000 + 30),
          ),
      horizon: 1440,
      version: model?.version ?? null,
      status: blocked ? 'BLOCKED' : 'ACTIVE',
      symbol,
      action,
      reason,
      price: prices[symbol],
      ...detail,
    };
  };
  if (!opt.storage || !riskValid(r)) return make('WAIT', 'storage');
  if (!feed.ready) return make('WAIT', 'offline');
  for (const symbol of [
    ...new Set(['BTCUSDT', ...book.positions.map((x) => x.symbol), ...feed.universe.map((x) => x.symbol)]),
  ]) {
    const t = ticks[symbol];
    if (
      prices[symbol] != null &&
      (!t ||
        t.symbol !== symbol ||
        t.price !== prices[symbol] ||
        !(prices[symbol] > 0) ||
        !t.exchangeMs ||
        clock - t.exchangeMs >= 30000 ||
        t.exchangeMs - clock > 2500 ||
        !pairs[symbol])
    )
      return make('WAIT', 'missing');
  }
  if (!prices.BTCUSDT) return make('WAIT', 'missing');
  if (opt.other) return make('WAIT', 'other');
  if (val.equity == null || val.open == null || book.incomplete || (book.sync && now - book.sync > 90))
    return make('WAIT', 'missing');
  const eq = val.equity;
  if (!(eq > 0)) return make('WAIT', 'capital');
  const { crash, stressed, invalid } = marketGate(feed);
  const weakest = [...rows].sort((a, b) => a.pnl! / a.cost - b.pnl! / b.cost)[0];
  const stopped = weakest && weakest.pnl! / weakest.cost <= -r.stop / 100;
  const lead = stopped ? weakest : rows[0];
  if (lead) {
    const s = lead.symbol,
      b = books[s],
      pair = pairs[s];
    const trim =
      (val.drawdown ?? 0) > r.drawdown / 100 || lead.value! > ((eq * r.limit) / 100) * 1.05 || crash;
    if (stopped || trim) {
      if (!bookOK(b, prices[s], clock) || !pair) return make('WAIT', 'book', s);
      const qty = stepDown(
        stopped ? lead.qty : Math.max(lead.qty * 0.25, lead.qty - (eq * r.limit) / 100 / b.bid),
        pair.step,
      );
      if (!(
        qty >= (pair.minQty ?? 0) &&
        qty * b.bid <= (pair.maxNotional ?? Infinity) &&
        qty * b.bid >= pair.min &&
        qty <= pair.max &&
        qty * b.bid <= b.bidSize * 0.1
      ))
        return make('WAIT', 'book', s);
      return make(stopped ? 'SELL' : 'REDUCE', stopped ? 'stop' : 'trim', s, {
        qty,
        amount: qty * b.bid,
        cost: qty * b.bid * ((r.fee + r.slip) / 100 + b.spread),
      });
    }
  }
  if (stressed) return make(rows.length ? 'WAIT' : 'STAY IN CASH', 'risk');
  if (invalid || !model || !research) return make('WAIT', invalid || 'stale');
  const eligible = new Map(
    research.forecasts
      .filter((f) => usableForecast(f, now) && f.version === model.version)
      .map((f) => [f.symbol, f]),
  );
  const current = eligible.get(main);
  if (main && (!current || rows.some((r) => !eligible.has(r.symbol)))) return make('WAIT', 'stale');
  if (now - opt.lastTrade < 1800) return make('WAIT', 'cooldown');
  let best: Decision | undefined,
    score = 0;
  for (const pair of feed.universe) {
    const s = pair.symbol,
      f = eligible.get(s),
      b = books[s],
      px = prices[s];
    if (
      !f ||
      f.p < 0.58 ||
      !bookOK(b, px, clock) ||
      b.flow < -0.45 ||
      b.imbalance < -0.6 ||
      rows.some((p) => p.symbol === s)
    )
      continue;
    if (
      Math.abs(px / f.price - 1) > 0.015 ||
      f.features.trend <= 0 ||
      !(f.features.atr_pct > 0 && f.features.atr_pct < 0.035) ||
      f.features.rsi > 75
    )
      continue;
    const rate = (r.fee + r.slip) / 100;
    const round = 2 * rate + b.spread;
    const net = (f.price * (1 + f.estimate)) / b.ask - 1 - round;
    const risk = Math.max(0.012, 2 * f.features.atr_pct, 1 - (f.price * (1 + f.lo)) / b.bid);
    if (!(net > 0.006 && risk <= r.stop / 100)) continue;
    const stop = stepDown(b.bid * (1 - risk), pair.tick);
    const target = stepDown(f.price * (1 + Math.min(f.estimate, f.hi)), pair.tick);
    let available = book.cash,
      room = eq * 0.6 - (eq - book.cash),
      edge = net - risk * 0.5,
      exitCost = 0;
    let correlation: number | undefined, sellQty: number | undefined;
    if (main && current) {
      const old = books[main];
      if (
        !bookOK(old, prices[main], clock) ||
        !pairs[main] ||
        rows[0].value! > old.bidSize * 0.02 ||
        rows[0].value! < pairs[main].min
      )
        continue;
      const matrix = research.correlations;
      if (!matrix || matrix.anchor !== current.anchor || matrix.anchor !== f.anchor) continue;
      correlation = matrix.hourly?.[main]?.[s];
      if (correlation == null || !Number.isFinite(correlation) || Math.abs(correlation) > 1) continue;
      sellQty = stepDown(rows[0].qty, pairs[main].step);
      if (!(
        sellQty >= (pairs[main].minQty ?? 0) &&
        sellQty * old.bid <= (pairs[main].maxNotional ?? Infinity) &&
        sellQty > 0 &&
        sellQty <= pairs[main].max &&
        sellQty * old.bid >= pairs[main].min
      ))
        continue;
      const holding = (current.price * (1 + current.estimate)) / prices[main] - 1;
      exitCost = sellQty * old.bid * (rate + old.spread);
      edge -= Math.max(0, holding) + exitCost / rows[0].value! + 0.005 * Math.abs(correlation);
      if (edge < 0.012) continue;
      available = sellQty * old.bid - exitCost;
      room += available;
    }
    const plan = size(pair, b, r, available, eq, room, stop, target);
    if (!plan || edge <= score || (main && plan.amount < rows[0].value! * 0.95)) continue;
    if (plan.loss + exitCost > (eq * r.budget) / 100 || plan.profit - exitCost < 1.5 * (plan.loss + exitCost))
      continue;
    // Longer validated windows may veto a deteriorating trend. They never multiply confidence.
    const deterioration = research.forecasts.some(
      (x) =>
        x.symbol === s &&
        [4320, 7200].includes(x.horizon) &&
        x.qualified &&
        !x.drift &&
        x.anchor <= x.issued &&
        x.issued <= now &&
        now - x.anchor < 18000 &&
        x.due > now &&
        x.p < 0.4 &&
        x.estimate < 0,
    );
    if (deterioration) continue;
    score = edge;
    best = make(main ? 'SWITCH' : 'BUY', main ? 'rotation' : 'entry', s, {
      ...plan,
      sellQty,
      correlation,
      profit: plan.profit - exitCost,
      loss: plan.loss + exitCost,
      from: main || undefined,
      stop,
      target,
      entry: b.ask,
      p: f.p,
      edge,
      source: f.id,
      cost: round * plan.amount + exitCost,
    });
  }
  if (best) return best;
  if (main && current && current.p >= 0.5 && current.estimate >= 0)
    return make('HOLD', 'held', main, {
      stop: rows[0].even! * (1 - r.stop / 100),
      source: current.id,
      p: current.p,
    });
  return make('WAIT', 'costs');
}
