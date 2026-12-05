// Service worker: avvio rapido (cache dei file dell'app), dati sempre freschi quando c'è rete, notifiche push.
const VERSION = 'bionews-v7';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js', 'js/util.js', 'js/i18n.js', 'js/store.js', 'js/data.js', 'js/ui.js', 'js/charts.js', 'js/notify.js', 'js/config.js', 'js/search.js',
  'js/views/feed.js', 'js/views/article.js', 'js/views/pipeline.js', 'js/views/watch.js', 'js/views/digest.js', 'js/views/settings.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// In sviluppo (localhost) niente cache, così le modifiche si vedono subito.
const DEV = ['localhost', '127.0.0.1'].includes(location.hostname);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (DEV || e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;

  // Dati: prima la rete, poi la copia salvata.
  if (url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request)),
    );
    return;
  }

  // File dell'app: copia salvata, aggiornata in background.
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const network = fetch(e.request).then((res) => {
        if (res.ok) caches.open(VERSION).then((c) => c.put(e.request, res.clone()));
        return res;
      }).catch(() => cached);
      return cached || network;
    }),
  );
});

// Notifiche push inviate dal server (payload JSON: { title, body, url }).
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'BioNews', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(data.title || 'BioNews', {
    body: data.body || '',
    icon: 'icons/icon-192.png',
    tag: data.tag,
    data: { url: data.url || '#/watch' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || '#/feed';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all[0];
    if (client) {
      client.postMessage({ type: 'navigate', url: target });
      return client.focus();
    }
    return self.clients.openWindow(`./${target}`);
  })());
});
