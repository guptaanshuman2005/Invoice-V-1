// InvoiceProIn Service Worker - Auto-purging Network-First Strategy (strict privacy exclusions)
const CACHE_NAME = 'invoiceproin-cache-v3';

const BYPASS_HOSTS = [
  'catalystserverless.in',
  'zohocdn.com',
  'zohomcp.in',
  'zohostratus.in',
  'supabase.co',
  'googletagmanager.com',
  'google-analytics.com',
  'analytics.google.com',
  'clarity.ms',
  'cashfree.com',
  'googleapis.com',
  'firebaseio.com',
  'api.postalpincode.in',
  'api.qrserver.com',
];

function shouldBypassHost(hostname) {
  const h = hostname.toLowerCase();
  return BYPASS_HOSTS.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

// Install: precache app shell and activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['/', '/index.html']).catch(() => {}))
  );
  self.skipWaiting();
});

// Activate: delete all old caches to guarantee users get fresh bundles
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : Promise.resolve(false))))
      )
      .then(() => self.clients.claim())
  );
});

// Fetch: Network-first for static same-origin assets only; never cache API/auth/payment responses
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (shouldBypassHost(url.hostname)) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__catalyst/') || url.pathname.startsWith('/workspace/')) {
    return;
  }
  if (url.searchParams.has('order_id') || req.headers.has('authorization') || req.headers.has('x-firebase-token')) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        const cacheControl = (networkRes.headers.get('cache-control') || '').toLowerCase();
        const isCacheable =
          networkRes &&
          networkRes.status === 200 &&
          url.origin === self.location.origin &&
          !cacheControl.includes('no-store') &&
          !cacheControl.includes('private');

        if (isCacheable) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkRes;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return (await caches.match('/index.html')) || (await caches.match('/'));
        }
        return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
      })
  );
});
