import { useState, useEffect, useRef } from 'react';
import { empty, asset, type Account } from './ledger';
import Decimal from 'decimal.js';

export const localOnly = () => location.protocol === 'https:';
export type Balance = {
  asset: string;
  free: string;
  locked: string;
  basis?: {
    cost: string | null;
    cost_basis_known: boolean;
    realized: string | null;
    fees: Record<string, string>;
  };
};
export type Snapshot = {
  synced_at: number;
  revision: number;
  streaming: boolean;
  canTrade: boolean;
  permissions: { read_only_safe: boolean; checked: boolean; ip_restrict: boolean };
  balances: Balance[];
  orders: Record<string, string>[];
  trades: Record<string, string>[];
  extra: Record<string, Record<string, string>[] | null>;
};
export function verified(data: Snapshot, now: number, overrides: Record<string, number> = {}): Account {
  if (
    data.permissions?.checked !== true ||
    data.permissions.read_only_safe !== true ||
    !Number.isSafeInteger(data.synced_at) ||
    now - data.synced_at > 60 ||
    now < data.synced_at - 3 ||
    !Array.isArray(data.balances) ||
    !Array.isArray(data.orders) ||
    !Array.isArray(data.trades) ||
    new Set(data.balances.map((x) => x.asset)).size !== data.balances.length
  )
    throw Error('sync');
  const book: Account = { ...empty(), sync: data.synced_at };
  for (const b of data.balances) {
    const free = new Decimal(b.free),
      locked = new Decimal(b.locked);
    if (
      !asset(b.asset) ||
      !Number.isFinite(free.plus(locked).toNumber()) ||
      !free.isFinite() ||
      free.lt(0) ||
      !locked.isFinite() ||
      locked.lt(0)
    )
      throw Error('balance');
    const units = free.plus(locked);
    if (!units.isPositive() || !units.gt(0)) throw Error('units');
    if (b.asset === 'USDC') {
      book.cash = free.toNumber();
      book.locked = locked.toNumber();
      continue;
    }
    const symbol = b.asset + 'USDC';
    const cost = b.basis?.cost_basis_known ? Number(b.basis.cost) : Number(overrides[symbol]);
    const known = Number.isFinite(cost) && cost > 0;
    book.positions.push({
      symbol,
      qty: units.toNumber(),
      cost: known ? cost : 0,
      unknown: !known,
      opened: data.synced_at,
      locked: locked.toNumber(),
    });
  }
  return book;
}
async function request(path: 'session' | 'portfolio' | 'disconnect', code?: string) {
  if (!localOnly()) throw Error('local');
  return fetch('/api/binance/' + path, {
    method: path === 'portfolio' ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: { 'X-Felo': '1', ...(code ? { 'X-Pair-Code': code } : {}) },
    signal: AbortSignal.timeout(52000),
    cache: 'no-store',
    redirect: 'error',
  });
}
export function usePrivateSync() {
  const [snapshot, show] = useState<Snapshot>();
  const [active, activate] = useState(document.body.dataset.connected==='1');
  const [status, report] = useState<
    'idle' | 'pairing' | 'synced' | 'delayed' | 'relink' | 'denied' | 'closeFailed'
  >('idle');
  const [overrides, set] = useState<Record<string, number>>({});
  const revision = useRef(-1);
  const generation = useRef(0);
  const quantities = useRef('');
  async function connect(code: string) {
    if (!localOnly() || active || status === 'pairing') return;
    const run = ++generation.current;
    report('pairing');
    try {
      const result = await request('session', code.trim());
      if (run !== generation.current) return;
      if (!result.ok) throw Error();
      activate(true);
    } catch {
      if (run === generation.current) report('relink');
    }
  }
  async function disconnect() {
    generation.current++;
    activate(false);
    show(undefined);
    set({});
    revision.current = -1;
    report('idle');
    try {
      const result = await request('disconnect');
      if (!result.ok && result.status !== 401) throw Error();
    } catch {
      report('closeFailed');
    }
  }
  useEffect(() => {
    if (!active) return;
    let timer = 0,
      stop = false,
      count = 0;
    async function poll() {
      try {
        const res = await request('portfolio');
        if (stop) return;
        if ([401, 403].includes(res.status)) {
          show(undefined);
          set({});
          report(res.status === 401 ? 'relink' : 'denied'); activate(false);
          return;
        }
        if (!res.ok) throw Error();
        const snap: Snapshot = await res.json();
        if (stop) return;
        verified(snap, Date.now() / 1000);
        const amounts = JSON.stringify(snap.balances.map((b) => [b.asset, b.free, b.locked]));
        if (revision.current !== snap.revision || quantities.current !== amounts) set({});
        quantities.current = amounts;
        revision.current = snap.revision;
        show(snap);
        report('synced');
        count = 0;
      } catch {
        if (stop) return;
        report('delayed');
        count++;
      }
      timer = window.setTimeout(poll, document.hidden ? 90000 : Math.min(120000, 30000 * 2 ** count));
    }
    void poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [active]);
  let account: Account | undefined;
  if (active) {
    try {
      if (!snapshot || status !== 'synced') throw Error();
      account = verified(snapshot, Date.now() / 1000, overrides);
    } catch {
      account = { ...empty(), incomplete: true, sync: snapshot?.synced_at || 1 };
    }
  }
  return {
    active,
    status,
    snapshot,
    account,
    connect,
    disconnect,
    overrides,
    override: (symbol: string, cost: number) => set((old) => ({ ...old, [symbol]: cost })),
  };
}
