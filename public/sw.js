// Ring Theory service worker: offline play, instant updates when online.
const SHELL_CACHE = 'rt-shell-v10';
const RUNTIME_CACHE = 'rt-runtime-v10';
const SHELL = [
  './',
  './index.html',
  './config.js',
  './songs.js',
  './reader/index.js',
  './reader/extract.js',
  './reader/outline.js',
  './reader/letters.js',
  './reader/recognize.js',
  './reader/musicxml.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-64.png'
];
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL_CACHE && k !== RUNTIME_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never cache account data or auth calls.
  if (url.hostname.endsWith('.supabase.co')) return;

  const sameOrigin = url.origin === self.location.origin;
  const isPage = req.mode === 'navigate' || (sameOrigin && /(\/|\.html|config\.js|songs\.js|feedback\.js|reader\/\w+\.js)$/.test(url.pathname));

  // The app page, its config and the songs module with its sheet music reader: network first so updates land right away, cache when offline.
  if (isPage) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then(c => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  // Icons, fonts, the Supabase client and the PDF viewer: serve from cache, refresh in the background.
  if (sameOrigin || CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.match(req).then(hit => {
        const net = fetch(req)
          .then(res => {
            if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(RUNTIME_CACHE).then(c => c.put(req, copy)); }
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
  }
});
