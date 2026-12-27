import { migrate, validateWallet, type Wallet } from './ledger';
import type { Decision } from './engine';

// Non-exportable device key. The browser profile remains the trust boundary.
type Sealed = { iv: Uint8Array; data: ArrayBuffer };
let db: IDBDatabase;
let key: CryptoKey;
let current: Wallet;
let pending = 0;
let failed = false;
let queue: Promise<void> = Promise.resolve();
const store = (mode: IDBTransactionMode = 'readonly') => db.transaction('vault', mode).objectStore('vault');
function wait<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
function finish(tx: IDBTransaction) {
  return new Promise<void>((ok, no) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => no(Error('storage'));
  });
}
async function seal(value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return { iv, data };
}
async function open<T>(row: Sealed): Promise<T> {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(row.iv) }, key, row.data);
  return JSON.parse(new TextDecoder().decode(data));
}
async function commit(w: Wallet, expected?: string) {
  const row = { ...(await seal(w)), revision: w.revision };
  const s = store('readwrite');
  const end = finish(s.transaction);
  const old = s.get('wallet');
  old.onsuccess = () => {
    if (expected !== old.result?.revision) return s.transaction.abort();
    if (old.result) s.put(old.result, 'previous');
    s.put(row, 'wallet');
  };
  await end;
}
export async function initialize() {
  const req = indexedDB.open('felo.personal.2', 2);
  req.onblocked = () => {
    const target = document.getElementById('root');
    if (target)
      target.textContent =
        'اقفل الصفحات القديمة للمنصة عشان نكمّل تحديث الدفتر. ما تمسحش بيانات الموقع. · Close older FELO tabs to continue without clearing data.';
  };
  req.onupgradeneeded = () => {
    const d = req.result;
    if (!d.objectStoreNames.contains('decisions'))
      d.createObjectStore('decisions', { keyPath: 'id' }).createIndex('time', 'issued');
    d.createObjectStore('vault');
  };
  db = await wait(req);
  db.onversionchange = () => db.close();
  key = await wait(store().get('key'));
  if (!key) {
    const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const s = store('readwrite');
    const end = finish(s.transaction);
    const check = s.get('key');
    check.onsuccess = () => {
      if (!check.result) s.put(generated, 'key');
    };
    await end;
    key = await wait(store().get('key'));
  }
  let row = await wait(store().get('wallet'));
  if (!row) {
    const old = localStorage.getItem('felo.wallet.2');
    const original = localStorage.getItem('crypto_ai_portfolio_v1');
    const w = validateWallet(old ? JSON.parse(old) : migrate(original ? JSON.parse(original) : undefined));
    const backup = await seal({ old, original });
    const s = store('readwrite');
    const prior = s.get('before-migration');
    prior.onsuccess = () => {
      if (!prior.result) s.add(backup, 'before-migration');
    };
    await finish(s.transaction);
    await commit(w);
    row = await wait(store().get('wallet'));
    if (JSON.stringify(await open(row)) !== JSON.stringify(w)) throw Error('migration');
    if (old && localStorage.getItem('felo.wallet.2') === old) localStorage.removeItem('felo.wallet.2');
  }
  current = validateWallet(await open<Wallet>(row));
  window.addEventListener('beforeunload', (e) => {
    if (pending) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'felo.revision' && e.newValue !== current.revision) {
      // Another tab may have committed. Never let a stale tab overwrite it.
      if (pending) return;
      void wait(store().get('wallet'))
        .then((row) => open<Wallet>(row))
        .then((w) => {
          if (!pending) {
            current = validateWallet(w);
            window.dispatchEvent(new Event('felo-reload'));
          }
        })
        .catch(fail);
    }
  });
}
export function wallet() {
  return current;
}
function fail() {
  failed = true;
  void wait(store().get('wallet'))
    .then((row) => open<Wallet>(row))
    .then((w) => {
      current = validateWallet(w);
      window.dispatchEvent(new Event('felo-reload'));
    })
    .catch(() => {
      /* The app stays locked on any unreadable store. */
    });
  window.dispatchEvent(new Event('felo-storage-error'));
}
export function saveWallet(w: Wallet) {
  if (failed) throw Error('storage');
  const before = current.revision;
  current = w;
  pending++;
  queue = queue
    .then(async () => {
      if (failed) return;
      await commit(w, before);
      localStorage.setItem('felo.revision', w.revision);
    })
    .catch(fail)
    .finally(() => {
      pending--;
    });
  return queue;
}
export async function previousWallet() {
  const row = await wait(store().get('previous'));
  return row ? validateWallet(await open<Wallet>(row)) : undefined;
}
export async function journal(d: Decision) {
  const sealed = await seal(d);
  const tx = db.transaction('decisions', 'readwrite');
  tx.objectStore('decisions').add({ id: crypto.randomUUID(), issued: d.issued, ...sealed });
  await finish(tx);
}
export async function recent() {
  const rows: (Sealed & Decision)[] = [];
  const tx = db.transaction('decisions');
  const req = tx.objectStore('decisions').index('time').openCursor(null, 'prev');
  req.onsuccess = () => {
    if (req.result && rows.length < 80) {
      rows.push(req.result.value);
      req.result.continue();
    }
  };
  await finish(tx);
  return Promise.all(rows.map((row) => (row.data ? open<Decision>(row) : Promise.resolve(row as Decision))));
}
