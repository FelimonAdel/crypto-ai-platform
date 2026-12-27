import { useEffect, useMemo, useRef, useState } from 'react';
import { pulse } from './pulse';
import { useEvaluation } from './minute';
import { eventBus } from '../core/eventBus';
import { useMarket, useHistory } from './feed';
import { decide, defaults, riskValid, why, type Risk, type Decision } from './engine';
import { empty, mark, migrate, validateWallet, replay, setTotal, type Wallet, type Account, type Entry } from './ledger';
import { computeIndicators, findLevels, trendOf, detectPatterns } from '../edge/indicators';
import { computeQuantBundle } from '../edge/quant';
import { labels } from './engine';
export { labels };
const walletKey = 'felo.wallet.2',
  riskKey = 'felo.limits.2',
  noteKey = 'felo.notify.2';
const read = (k: string) => JSON.parse(localStorage.getItem(k) ?? 'null');
function load() {
  try {
    const w = validateWallet(read(walletKey) ?? migrate(read('crypto_ai_portfolio_v1')));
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
function openRegistry(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const req = indexedDB.open('felo.personal.2', 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore('decisions', { keyPath: 'id' }).createIndex('time', 'issued');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}
function recent(db: IDBDatabase, accept: (rows: Decision[]) => void) {
  const rows: Decision[] = [];
  const q = db.transaction('decisions').objectStore('decisions').index('time').openCursor(null, 'prev');
  q.onsuccess = () => {
    const cursor = q.result;
    if (cursor && rows.length < 80) {
      rows.push(cursor.value);
      cursor.continue();
    } else accept(rows);
  };
}
function save(db: IDBDatabase, d: Decision) {
  return new Promise<void>((ok, fail) => {
    const tx = db.transaction('decisions', 'readwrite');
    tx.objectStore('decisions').add(d);
    tx.oncomplete = () => ok();
    tx.onabort = () => fail(tx.error);
  });
}
export function useStation() {
  const [local, set] = useState(load);
  const { w, risk, lang, alerts } = local;
  const ar = !lang;
  const tr = (a: string, b: string) => (ar ? a : b);
  const [focus, focusOn] = useState('BTCUSDT'),
    [period, interval] = useState('1h');
  const [quote, setQuote] = useState('USDT');
  const [bridge, setBridge] = useState<Account>();
  const wallet = bridge ? { ...w, books: { USDT: bridge }, revision: 'local-' + bridge.sync } : w;
  const account = wallet.books[quote] ?? empty();
  const holdings = Object.values(wallet.books)
    .flatMap((b) => b.positions.map((p) => p.symbol))
    .join(',');
  const feed = useMarket(focus, holdings);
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
  const [db, setDb] = useState<IDBDatabase>();
  const [history, historySet] = useState<Decision[]>([]);
  const [error, setError] = useState(false);
  const [message, say] = useState('');
  const [last, lastSet] = useState<Decision>();
  const [notices, notify] = useState<{ action: Decision['action']; reason: Decision['reason']; symbol: string; watch: string }[]>([]);
  const undos = useRef<Wallet[]>([]);
  const previous = useRef<Decision>();
  const lastAction = useRef(0);
  const cooldown = useRef<Record<string, number>>({});
  useEffect(() => {
    let closed = false;
    let conn: IDBDatabase | undefined;
    openRegistry()
      .then((db) => {
        if (closed) {
          db.close();
          return;
        }
        conn = db;
        recent(db, (rows) => {
          if (closed) return;
          const prev = rows.find((d) => ['BUY', 'SELL', 'REDUCE', 'SWITCH'].includes(d.action));
          lastAction.current = prev?.issued ?? 0;
          historySet(rows);
          setDb(db);
        });
      })
      .catch(() => setError(true));
    const reload = (e: StorageEvent) => {
      if (!e.key || e.key === walletKey) undos.current = [];
      set(load());
    };
    window.addEventListener('storage', reload);
    return () => {
      closed = true;
      conn?.close();
      window.removeEventListener('storage', reload);
    };
  }, []);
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
    if ((read(walletKey)?.revision ?? 'initial') !== w.revision) {
      set(load());
      throw Error('changed');
    }
    const updated = validateWallet({ ...next, revision: crypto.randomUUID() });
    if (remember) undos.current = [...undos.current.slice(-9), w];
    if (!write(walletKey, JSON.stringify(updated))) throw Error('storage');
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
    // Refuse to erase holdings carried over from a pre-journal wallet.
    const original = replay(account.log, quote);
    if (account.incomplete || original.cash !== account.cash || original.realized !== account.realized ||
        original.funded !== account.funded || original.positions.length !== account.positions.length ||
        account.positions.some(p => !original.positions.some(x => x.symbol === p.symbol &&
          x.qty === p.qty && x.cost === p.cost && x.opened === p.opened))) throw Error('history');
    const book = replay(log, quote);
    const peak = Math.max(0, account.peak + (book.funded - account.funded));
    persist(
      { ...w, books: { ...w.books, [quote]: { ...book, peak: Math.max(peak, book.funded) } } },
      true,
    );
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
    try { persist(prev, false); } catch { undos.current = []; return false; }
    undos.current = undos.current.slice(0, -1);
    return true;
  }
  function changeRisk(n: Risk) {
    if (!riskValid(n)) throw Error('risk');
    write(riskKey, JSON.stringify(n));
    eventBus.emit('RISK_UPDATED');
  }
  const value = mark(account, feed.prices, (risk.fee + risk.slip) / 100);
  const usdt = wallet.books.USDT;
  const usdtValue = mark(usdt, feed.prices, (risk.fee + risk.slip) / 100);
  const other = Object.entries(wallet.books).some(
    ([q, b]) => q !== 'USDT' && (b.cash > 0 || b.positions.length > 0),
  );
  const usdtBook = wallet.books.USDT;
  const base = decide(feed, usdtBook, wallet.revision, risk, {
    storage: local.ok && !error && !!db,
    other,
    lastTrade: Math.max(
      ...usdt.log
        .slice(0, 20)
        .filter((e) => ['BUY', 'SELL'].includes(e.kind))
        .map((e) => e.time),
      0,
    ),
  });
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
  const quick = pulse(feed, feed.scan, usdtBook, risk, d);
  const evaluation = useEvaluation(quick, feed.scan, feed.clock, feed.prices);
  const warning = usdtBook.positions.find(
    (p) =>
      feed.prices[p.symbol] &&
      p.cost > 0 &&
      feed.prices[p.symbol] * p.qty * (1 - (risk.fee + risk.slip) / 100) <= p.cost * (1 - risk.stop * 0.008),
  );
  const thin = usdtBook.positions.find(
    (p) => feed.books[p.symbol]?.shock && Math.abs(feed.clock - feed.books[p.symbol].time) < 27000,
  );
  const nearTarget = history.find(
    (old) =>
      old.target &&
      old.expires > now &&
      old.target * 0.995 <= feed.prices[old.symbol] &&
      usdtBook.positions.some((p) => p.symbol === old.symbol),
  );
  const event = feed.research?.news.find((n) => n.risk && now >= n.time && now - n.time < 7200);
  const watch = feed.ready
    ? thin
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
    if (!db || error || !local.ok) return;
    const changed = priorScene.current !== scene;
    if (!changed && previous.current?.id === d.id && watch === lastNotice.current) return;
    const old = previous.current;
    if (changed && old && old.reason !== 'storage' && old.action !== d.action) lastSet(old);
    if (changed && ['BUY', 'SELL', 'SWITCH', 'REDUCE'].includes(d.action)) lastAction.current = now;
    previous.current = d;
    priorScene.current = scene;
    if (old?.id !== d.id)
      void save(db, d)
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
      notify((a) => [{ action: d.action, reason: d.reason, symbol: d.symbol, watch }, ...a].slice(0, 10));
      if (alerts && 'Notification' in window && Notification.permission === 'granted') {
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
      value.equity <= account.peak
    )
      return;
    const id = setTimeout(() => {
      try {
        persist({ ...w, books: { ...w.books, [quote]: { ...account, peak: value.equity! } } }, false);
      } catch {
        setError(true);
      }
    }, 400);
    return () => clearTimeout(id);
  }, [quote, account, bridge, value.equity != null && value.equity > account.peak]);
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
    usdtValue,
    chart,
    data,
    decision: d,
    quick,
    evaluation,
    last,
    history,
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
    setBridge,
    error: error || !local.ok,
    message,
    say,
    alerts,
    notifications,
    language: () => write('felo_lang_v1', ar ? 'en' : 'ar'),
  };
}
export type Station = ReturnType<typeof useStation>;
