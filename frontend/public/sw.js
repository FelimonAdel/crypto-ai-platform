/* Service Worker for Crypto AI PWA:
 * - Network-first for HTML navigations & ai-snapshot.json so updates appear immediately (never stuck on stale cache).
 * - Cache-first for hashed static assets & icons for instant mobile launches.
 */
const CACHE = 'crypto-ai-v33';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('crypto-ai-') && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live snapshot or HTML aggressively — always prefer fresh network
  const isNav = req.mode === 'navigate' || req.headers.get('accept')?.includes('text/html');
  const isData = url.pathname.includes('/data/') || url.pathname.startsWith('/api/');
  if (isData) return;
  if (isNav) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches
              .open(CACHE)
              .then((c) => c.put(req, copy))
              .catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(req)),
    );
    return;
  }

  // Immutable hashed bundles & icons: cache-first
  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches
                .open(CACHE)
                .then((c) => c.put(req, copy))
                .catch(() => undefined);
            }
            return res;
          }),
      ),
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(new URL('./#home', self.registration.scope).href));
});
