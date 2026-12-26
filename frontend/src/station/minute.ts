import { useEffect, useRef, useState } from 'react';
import {
  collectMinute,
  observe,
  settle,
  type Signal,
  type Observation,
  type Outcome,
  type Scan,
} from './pulse';

function registry(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const req = indexedDB.open('felo.speed.1', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('watches', { keyPath: 'key' });
      req.result.createObjectStore('results', { keyPath: 'key' });
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}
type Score = {
  observed: number;
  done: number;
  positive: number;
  pending: number;
  late: number;
  relative: number;
  better: number;
  recent: (Observation & Partial<Outcome>)[];
};
export function useEvaluation(
  signal: Signal,
  scan: Scan | undefined,
  clock: number,
  prices: Record<string, number>,
) {
  const [score, set] = useState<Score>();
  const [failed, fail] = useState(false);
  const key = signal.watch?.symbol;
  const tick = signal.anchor;
  useEffect(() => {
    if (!scan || !tick || !scan.stats.BTCUSDT || signal.reason === 'stale') return;
    let closed = false;
    const item = observe(signal, clock, prices);
    registry()
      .then((db) => {
        if (closed) {
          db.close();
          return;
        }
        const tx = db.transaction(['watches', 'results'], 'readwrite');
        const log = tx.objectStore('watches'),
          out = tx.objectStore('results');
        const watches = log.getAll(),
          results = out.getAll();
        let next: Score;
        results.onsuccess = () => {
          const observations: Observation[] = watches.result;
          if (item && !observations.some((x) => x.key === item.key)) {
            log.add(item);
            observations.push(item);
          }
          const rows = new Map<string, Outcome>(results.result.map((x) => [x.key, x]));
          for (const o of observations) {
            if (rows.has(o.key)) continue;
            const result = settle(o, scan);
            if (result) {
              rows.set(o.key, result);
              out.add(result);
            }
          }
          const all = [...rows.values()];
          next = {
            observed: observations.length,
            done: all.length,
            positive: all.filter((y) => y.net > 0).length,
            relative: all.filter((y) => y.relative != null).length,
            better: all.filter((y) => y.relative != null && y.relative > 0).length,
            pending: observations.filter((o) => o.due > clock).length,
            late: observations.filter((o) => o.due <= clock && !rows.has(o.key)).length,
            recent: observations
              .slice(-8)
              .reverse()
              .map((o) => ({ ...o, ...rows.get(o.key) })),
          };
        };
        tx.oncomplete = () => {
          db.close();
          if (!closed) {
            set(next);
            fail(false);
          }
        };
        tx.onabort = () => {
          db.close();
          if (!closed) fail(true);
        };
      })
      .catch(() => {
        if (!closed) fail(true);
      });
    return () => {
      closed = true;
    };
  }, [tick, key, scan]);
  return { score, failed };
}
export function useMinute(ready: boolean, clock: number, names: string[], held: string) {
  const [scan, setScan] = useState<Scan>();
  const [busy, working] = useState(false);
  const current = useRef(names);
  current.current = names;
  const anchor = Math.floor((clock - 1700) / 60000) * 60000;
  const active = ready && names.length >= 3 && !document.hidden;
  useEffect(() => {
    if (!active) {
      working(false);
      return;
    }
    let cancelled = false;
    working(true);
    collectMinute([...held.split(',').filter(Boolean), ...current.current], anchor, () => cancelled)
      .then((x) => {
        if (!cancelled) setScan(x);
      })
      .finally(() => {
        if (!cancelled) working(false);
      });
    return () => {
      cancelled = true;
    };
  }, [anchor, active, held]);
  return { scan: active ? scan : undefined, busy };
}
