/* Service worker : coquille hors ligne et affichage des notifications.
   Aucun serveur, aucun push : l'app affiche elle-même l'alerte quand un signal
   est confirmé, le service worker la rend visible écran éteint ou app en fond. */

const CACHE = 'or-momentum-v13';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/deriv.js',
  './js/or_momentum.js',
  './js/asian_range_a.js',
  './js/asan_journal.js',
  './js/turtle_c.js',
  './js/turtle_journal.js',
  './js/notifications.js',
  './js/audit_stats.js',
  './js/disponibilite.js',
  './manifest.webmanifest',
  './favicon.ico',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/* Réseau d'abord : une mise à jour est servie dès qu'on est en ligne, le cache
   prend le relais hors ligne. */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((response) => {
        const copie = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copie)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })
        .then((cache) => cache || caches.match('./index.html'))),
  );
});

/* Notification envoyée par le workflow GitHub (app fermée comprise). */
self.addEventListener('push', (event) => {
  let charge = { title: 'Or Momentum', body: 'Nouveau signal XAUUSD M15.', url: './' };
  try {
    if (event.data) charge = { ...charge, ...event.data.json() };
  } catch {
    if (event.data) charge.body = event.data.text();
  }
  /* Trace locale : elle permet à la page de dire si une alerte est bien
     arrivée app fermée, sans dépendre du journal GitHub. */
  const trace = caches.open('or-momentum-recues').then((cache) => cache.put(
    './push-recue',
    new Response(JSON.stringify({
      titre: charge.title, corps: charge.body, cle: charge.cle || null, unite: charge.unite || null, at: Date.now(),
    })),
  ));
  event.waitUntil(Promise.all([trace, self.registration.showNotification(charge.title, {
      body: charge.body,
      tag: charge.tag || 'or-momentum',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      vibrate: [180, 90, 180],
      requireInteraction: true,
      data: { url: charge.url || './' },
    })]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const cible = event.notification.data?.url || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(cible);
    }),
  );
});
