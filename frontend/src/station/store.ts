import { useEffect, useMemo, useRef, useState } from 'react';
import { pulse } from './pulse';
import { useEvaluation } from './minute';
import { eventBus } from '../core/eventBus';
import { useMarket, useHistory } from './feed';
import * as vault from './vault';
import { usePrivateSync } from './privateSync';
import { personal, eventShield, limits } from './guard';
import { defaults, riskValid, why, type Risk, type Decision } from './engine';
import {
  empty,
  mark,
  changeSince,
  migrate,
  validateWallet,
  rebuild,
  setTotal,
  type Wallet,
  type Account,
  type Entry,
} from './ledger';
import { computeIndicators, findLevels, trendOf, detectPatterns } from '../edge/indicators';
import { computeQuantBundle } from '../edge/quant';
import { labels } from './engine';
export { labels };
const riskKey = 'felo.limits.2',
  noteKey = 'felo.notify.2';
const read = (k: string) => JSON.parse(localStorage.getItem(k) ?? 'null');
function load() {
  try {
    const w = validateWallet(vault.wallet());
    const risk: Risk = read(riskKey) ?? defaults;
    if (!riskValid(risk)) throw Error();
    return {
      w,
      risk,
      ok: true,
      lang: localStorage.getItem('felo_lang_v1') === 'en' ? 1 : 0,
      alerts: !!read(noteKey),
    };
  } catch {
    return { w: migrate(), risk: defaults, ok: false, lang: 0, alerts: false };
  }
}
export function useStation() {
  const [local, set] = useState(load);
  const { w, lang, alerts } = local;
  const [protection, protect] = useState(true);
  const [confirmed, approve] = useState<Record<string, number>>({});
  const [dailyLimit, setDaily] = useState(() => {
    const saved = Number(localStorage.getItem('felo.daily'));
    return [0.5, 1, 1.5, 2, 3, 5].includes(saved) ? saved : 2;
  });
  const [pro, professional] = useState(false);
  const [hidden, hide] = useState(false);
  const [light, theme] = useState(false);
  const [saving, savingSet] = useState(false);
  const risk = limits(local.risk, protection);
  const connection = usePrivateSync();
  const bridge = connection.account;
  const ar = !lang;
  const tr = (a: string, b: string) => (ar ? a : b);
  const [focus, focusOn] = useState('BTCUSDC'),
    [period, interval] = useState('1h');
  const [chosen, setQuote] = useState(
    () => Object.keys(w.books).find((q) => w.books[q].cash > 0 || w.books[q].positions.length) ?? 'USDC',
  );
  const quote = bridge ? 'USDC' : chosen;
  const wallet: Wallet = bridge
    ? {
        watch: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
        books: { USDT: empty(), USDC: bridge },
        revision: 'local-' + connection.snapshot?.revision,
      }
    : w;
  const account = wallet.books[quote] ?? empty();
  const holdings = Object.values(wallet.books)
    .flatMap((b) => b.positions.map((p) => p.symbol))
    .join(',');
  const feed = useMarket(focus, holdings, quote);
  const chart = useHistory(focus, period);
  const data = useMemo(() => {
    if (!chart || chart.bars.length < 55) return;
    const bars = computeIndicators(chart.bars);
    return {
      last: bars[bars.length - 1],
      ...computeQuantBundle(bars),
      ...findLevels(bars),
      trend: trendOf(bars),
      patterns: detectPatterns(bars).slice(-3),
    };
  }, [chart]);
  const [db, setDb] = useState(false);
  const [history, historySet] = useState<Decision[]>([]);
  const [error, setError] = useState(false);
  const [message, say] = useState('');
  const [last, lastSet] = useState<Decision>();
  const [notices, notify] = useState<
    {
      action: Decision['action'];
      reason: Decision['reason'];
      symbol: string;
      watch: string;
      time: number;
      price?: number;
      high: boolean;
    }[]
  >([]);
  const undos = useRef<Wallet[]>([]);
  const previous = useRef<Decision>();
  const lastAction = useRef(0);
  const cooldown = useRef<Record<string, number>>({});
  useEffect(() => {
    let closed = false;
    void vault
      .recent()
      .then((rows) => {
        if (closed) return;
        lastAction.current =
          rows.find((d) => ['BUY', 'SELL', 'REDUCE', 'SWITCH'].includes(d.action))?.issued ?? 0;
        historySet(rows);
        setDb(true);
      })
      .catch(() => setError(true));
    const reload = () => {
      undos.current = [];
      set(load());
    };
    const storage = (e: StorageEvent) => {
      if (e.key !== 'felo.revision' && e.key?.startsWith('felo.')) set(load());
    };
    const fail = () => {
      setError(true);
      savingSet(false);
    };
    window.addEventListener('storage', storage);
    window.addEventListener('felo-reload', reload);
    window.addEventListener('felo-storage-error', fail);
    return () => {
      closed = true;
      window.removeEventListener('storage', storage);
      window.removeEventListener('felo-reload', reload);
      window.removeEventListener('felo-storage-error', fail);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
  }, [light]);
  useEffect(() => {
    document.documentElement.lang = ar ? 'ar' : 'en';
    document.documentElement.dir = ar ? 'rtl' : 'ltr';
  }, [ar]);
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => say(''), 4500);
      return () => clearTimeout(t);
    }
  }, [message]);
  function write(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
      set(load());
      return true;
    } catch {
      setError(true);
      return false;
    }
  }
  function persist(next: Wallet, remember = true) {
    if (bridge || !local.ok || error) throw Error('locked');
    if (vault.wallet().revision !== w.revision) {
      set(load());
      throw Error('changed');
    }
    const updated = validateWallet({ ...next, revision: crypto.randomUUID() });
    if (remember) undos.current = [...undos.current.slice(-9), w];
    savingSet(true);
    void vault.saveWallet(updated).then(() => {
      if (vault.wallet().revision === updated.revision) savingSet(false);
    });
    set(load());
    eventBus.emit('PORTFOLIO_UPDATED', { version: updated.revision });
  }
  function update(next: Wallet) {
    persist(next, true);
  }
  function commit(b: Account) {
    persist({ ...w, books: { ...w.books, [quote]: b } }, true);
  }
  /** Rewrite the ledger from an edited log, keeping the drawdown baseline tied to net funding. */
  function rewrite(log: Entry[]) {
    let legacy: Account | undefined;
    if (quote === 'USDT' && !account.opening) {
      try {
        const old = read('crypto_ai_portfolio_v1');
        if (old) legacy = migrate(old).books.USDT;
      } catch {
        /* Rebuild only if the journal reconciles independently. */
      }
    }
    const book = rebuild(account, log, quote, legacy);
    const peak = Math.max(0, account.peak + (book.funded - account.funded));
    persist({ ...w, books: { ...w.books, [quote]: { ...book, peak: Math.max(peak, book.funded) } } }, true);
  }
  function removeEntry(index: number) {
    if (index < 0 || index >= account.log.length) throw Error('entry');
    rewrite(account.log.filter((_, i) => i !== index));
  }
  function editEntry(index: number, patch: Partial<Entry>) {
    if (index < 0 || index >= account.log.length) throw Error('entry');
    rewrite(account.log.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }
  function changeTotal(target: number) {
    const book = setTotal(account, target, feed.prices, quote);
    if (book !== account) commit(book);
  }
  function undo() {
    const prev = undos.current[undos.current.length - 1];
    if (!prev) return false;
    try {
      persist(prev, false);
    } catch {
      undos.current = [];
      return false;
    }
    undos.current = undos.current.slice(0, -1);
    return true;
  }
  function changeRisk(n: Risk) {
    if (!riskValid(n)) throw Error('risk');
    write(riskKey, JSON.stringify(n));
    eventBus.emit('RISK_UPDATED');
  }
  const value = mark(account, feed.prices, (risk.fee + risk.slip) / 100);
  const other = Object.entries(wallet.books).some(
    ([q, b]) => q !== quote && (b.cash > 0 || b.positions.length > 0),
  );
  const utcDay = Math.floor(feed.clock / 86400000);
  const first = (ago: number) => account.marks?.find((m) => Math.floor(m.time / 86400) === utcDay - ago);
  const daily = first(0);
  const delta = changeSince(daily, account, value.equity);
  const dayLoss = delta == null || !daily ? undefined : -delta / daily.equity;
  const periods = [0, 7, 30].map((days) => ({
    days,
    point: first(days),
    change: changeSince(first(days), account, value.equity),
  }));
  const needsMark =
    local.ok &&
    !error &&
    !bridge &&
    feed.ready &&
    !account.incomplete &&
    value.equity != null &&
    value.equity > 0 &&
    !daily &&
    !account.marks?.some((m) => m.time > feed.clock / 1000);
  const base = personal(
    feed,
    account,
    wallet.revision,
    risk,
    {
      storage: local.ok && !error && !!db,
      other,
      lastTrade: Math.max(
        ...account.log.filter((e) => ['BUY', 'SELL'].includes(e.kind)).map((e) => e.time),
        ...(connection.snapshot?.trades.slice(0, 1).map((x) => Number(x.time) / 1000) ?? []),
        0,
      ),
    },
    {
      quote,
      confirmed,
      protection,
      dayLoss,
      dailyLimit,
      canTrade: !bridge || (connection.snapshot?.canTrade === true && !connection.snapshot.orders.length),
    },
  );
  const now = feed.clock / 1000;
  const prev = previous.current;
  const same =
    prev?.action === base.action &&
    prev.symbol === base.symbol &&
    prev.reason === base.reason &&
    prev.portfolio === base.portfolio &&
    prev.version === base.version &&
    prev.source === base.source;
  const proposed =
    ['BUY', 'SWITCH'].includes(base.action) && !same && now - lastAction.current < 1800
      ? {
          ...base,
          id: base.id + '-cooldown',
          action: 'WAIT' as const,
          reason: 'cooldown' as const,
          symbol: '',
          price: undefined,
          entry: undefined,
          target: undefined,
          amount: undefined,
          qty: undefined,
          stop: undefined,
          profit: undefined,
          loss: undefined,
          from: undefined,
          p: undefined,
          edge: undefined,
          cost: undefined,
          sellQty: undefined,
          correlation: undefined,
        }
      : base;
  const reuse =
    prev &&
    same &&
    prev.expires > now &&
    prev.version === proposed.version &&
    prev.policy === proposed.policy &&
    prev.status === proposed.status &&
    prev.action === proposed.action &&
    prev.price === proposed.price &&
    prev.entry === proposed.entry &&
    prev.target === proposed.target &&
    prev.stop === proposed.stop &&
    prev.qty === proposed.qty &&
    prev.amount === proposed.amount &&
    prev.cost === proposed.cost &&
    prev.correlation === proposed.correlation &&
    prev.sellQty === proposed.sellQty &&
    prev.loss === proposed.loss &&
    prev.profit === proposed.profit;
  const d = reuse ? prev : proposed;
  const quick = pulse(feed, feed.scan, account, risk, d);
  const evaluation = useEvaluation(
    quick,
    bridge || quick.watch?.vs ? undefined : feed.scan,
    feed.clock,
    feed.prices,
  );
  const warning = account.positions.find(
    (p) =>
      feed.prices[p.symbol] &&
      p.cost > 0 &&
      feed.prices[p.symbol] * p.qty * (1 - (risk.fee + risk.slip) / 100) <= p.cost * (1 - risk.stop * 0.008),
  );
  const thin = account.positions.find(
    (p) => feed.books[p.symbol]?.shock && Math.abs(feed.clock - feed.books[p.symbol].time) < 27000,
  );
  const nearTarget =
    !bridge &&
    history.find(
      (old) =>
        old.portfolio === wallet.revision &&
        old.target &&
        old.expires > now &&
        old.target * 0.995 <= feed.prices[old.symbol] &&
        account.positions.some((p) => p.symbol === old.symbol),
    );
  const event = feed.research?.news.find((n) => n.risk && now >= n.time && now - n.time < 7200);
  const shield = eventShield(feed);
  const watch = feed.ready
    ? shield
      ? shield.name + ' · ' + tr('موعد اقتصادي مهم', 'High impact event')
      : thin
        ? thin.symbol + ' · ' + tr('السيولة قلت بسرعة', 'Liquidity drop')
        : warning
          ? warning.symbol + ' · ' + tr('قريب من حد الخسارة أو عدّاه', 'Near or past the loss threshold')
          : nearTarget
            ? nearTarget.symbol + ' · ' + tr('قريب من الهدف', 'Near target')
            : quick.fading
              ? quick.fading.symbol +
                ' · ' +
                tr('المكسب بيتراجع وضغط البيع زاد', 'Profit retracement with selling pressure')
              : quick.watch && !evaluation.failed
                ? quick.watch.symbol +
                  ' · ' +
                  tr('زخم للمراقبة فقط • راجع القرار', 'Momentum watch only • check decision')
                : event
                  ? event.source + ' · ' + tr('تنبيه خبر محتمل', 'News risk flag')
                  : ''
    : '';
  const scene = [d.action, d.reason, d.symbol, d.portfolio, d.version, d.source, JSON.stringify(risk)].join(
    '/',
  );
  const priorScene = useRef('');
  const lastNotice = useRef('');
  useEffect(() => {
    lastSet(undefined);
    previous.current = undefined;
    notify([]);
    priorScene.current = '';
    lastNotice.current = '';
    approve({});
  }, [connection.active, w.name, quote]);

  useEffect(() => {
    if (!db || error || !local.ok || saving) return;
    const changed = priorScene.current !== scene;
    if (!changed && previous.current?.id === d.id && watch === lastNotice.current) return;
    const old = previous.current;
    if (
      changed &&
      old &&
      old.reason !== 'storage' &&
      (old.action !== d.action || old.reason !== d.reason || old.symbol !== d.symbol)
    )
      lastSet(old);
    if (changed && ['BUY', 'SELL', 'SWITCH', 'REDUCE'].includes(d.action)) lastAction.current = now;
    previous.current = d;
    priorScene.current = scene;
    if (old?.id !== d.id && !bridge)
      void vault
        .journal(d)
        .then(() => historySet((records) => [d, ...records].slice(0, 80)))
        .catch(() => setError(true));
    eventBus.emit('DECISION_PUBLISHED', { id: d.id }, false);
    const alarm = [d.action, d.reason, d.symbol, watch].join('/');
    const trigger =
      (!!watch && watch !== lastNotice.current) ||
      (changed &&
        old &&
        old.reason !== 'storage' &&
        (old.reason !== d.reason || old.action !== d.action || old.symbol !== d.symbol));
    lastNotice.current = watch;
    if (trigger && now - (cooldown.current[alarm] ?? 0) > 600) {
      cooldown.current[alarm] = now;
      const text =
        (watch ? watch + ' · ' : '') + labels[d.action][lang] + ' · ' + d.symbol + ' ' + why[d.reason][lang];
      notify((a) =>
        [
          {
            action: d.action,
            reason: d.reason,
            symbol: d.symbol,
            watch,
            time: now,
            price: d.price,
            high: !!(thin || warning || shield || d.reason === 'offline' || d.reason === 'risk'),
          },
          ...a,
        ].slice(0, 10),
      );
      if (!bridge && !hidden && alerts && 'Notification' in window && Notification.permission === 'granted') {
        void navigator.serviceWorker
          ?.getRegistration()
          .then((reg) => reg?.showNotification('FELO • Spot', { body: text, tag: 'felo-action' }))
          .catch(() => say(tr('تعذّر إرسال التنبيه', 'Notification failed')));
      }
    }
  }, [scene, db, error, now, d.id, watch]);
  useEffect(() => {
    if (
      !local.ok ||
      bridge ||
      error ||
      value.equity == null ||
      !feed.ready ||
      (!needsMark && value.equity <= account.peak)
    )
      return;
    const id = setTimeout(() => {
      try {
        const marks = needsMark
          ? [
              ...(account.marks ?? []),
              { time: feed.clock / 1000, equity: value.equity!, funded: account.funded },
            ]
          : account.marks;
        persist(
          {
            ...w,
            books: {
              ...w.books,
              [quote]: { ...account, marks, peak: Math.max(account.peak, value.equity!) },
            },
          },
          false,
        );
      } catch {
        setError(true);
      }
    }, 400);
    return () => clearTimeout(id);
  }, [
    quote,
    account,
    bridge,
    needsMark,
    feed.ready,
    w.revision,
    value.equity != null && value.equity > account.peak,
  ]);
  async function notifications() {
    if (alerts) {
      write(noteKey, 'false');
      return;
    }
    if (
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      (await Notification.requestPermission()) !== 'granted'
    )
      return say(tr('الإشعارات غير متاحة أو الإذن مرفوض', 'Notifications unavailable or denied'));
    write(noteKey, 'true');
  }
  function toggle(s: string) {
    update({ ...w, watch: w.watch.includes(s) ? w.watch.filter((x) => x !== s) : [...w.watch, s] });
  }
  return {
    ar,
    tr,
    lang,
    focus,
    focusOn,
    period,
    interval,
    quote,
    setQuote,
    account,
    feed,
    value,
    chart,
    data,
    decision: d,
    quick,
    evaluation,
    last,
    history: bridge ? [] : history,
    notices,
    wallet,
    risk,
    changeRisk,
    update,
    commit,
    removeEntry,
    editEntry,
    changeTotal,
    undo,
    canUndo: undos.current.length > 0,
    toggle,
    bridge,
    connection,
    protection,
    protect,
    confirmed,
    approve,
    dailyLimit,
    setDaily: (n: number) => {
      if (write('felo.daily', String(n))) setDaily(n);
    },
    dayLoss,
    periods,
    rawRisk: local.risk,
    pro,
    professional,
    hidden,
    hide,
    light,
    theme,
    saving,
    error: error || !local.ok,
    message,
    say,
    alerts,
    notifications,
    language: () => write('felo_lang_v1', ar ? 'en' : 'ar'),
  };
}
export type Station = ReturnType<typeof useStation>;
