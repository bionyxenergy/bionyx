/* PED service worker — durable offline caching of the app shell and its lazy libraries.
   Strategy: stale-while-revalidate for same-origin, cache-on-first-use for cross-origin
   (so the OCR / Excel engines and the app HTML keep working offline after one online visit).
   Updates: a new worker waits until the page asks it to take over ({type:'SKIP_WAITING'}), so the
   app can show "Update available — tap to refresh" instead of swapping code under an open session.
   The very first install (no page controlled yet) still activates straight away. */
const CACHE = 'ped-shell-v3';
// Live data (food search, barcode lookups) always goes to the network and is never stored here;
// the app keeps the foods a person actually picks in its own data instead.
const LIVE_HOSTS = ['openfoodfacts.org'];

self.addEventListener('install', e => {
  // First install: nothing to interrupt, take over immediately. Later installs wait for the page's go-ahead.
  e.waitUntil((async () => { try { if (!self.registration.active) await self.skipWaiting(); } catch (_) {} })());
});
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', e => { e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  try { const h = new URL(req.url).hostname; if (LIVE_HOSTS.some(d => h === d || h.endsWith('.' + d))) return; } catch (_) {}
  // The app's own "is there a newer version?" check asks for a fresh copy: let it go straight to the network.
  // It also refreshes the cached copy, so the reload that follows opens the new version.
  if (req.cache === 'no-store') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        try { if (res && res.ok) await cache.put(req.url, res.clone()); } catch (_) {}
        return res;
      } catch (err) {
        const cached = await cache.match(req.url);
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    const network = fetch(req).then(res => {
      try { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); } catch (_) {}
      return res;
    }).catch(() => cached);
    // same-origin: serve cache first then refresh; cross-origin (CDN libs): same, so they survive offline
    return cached || network;
  })());
});
