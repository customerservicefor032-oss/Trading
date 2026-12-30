/* Service worker : coquille hors ligne + affichage des notifications.
   Les alertes déclenchées par l'app passent par registration.showNotification ;
   le gestionnaire `push` est prêt pour un envoi serveur (Web Push / VAPID). */

const CACHE = 'gsp-v67';
/* Push reçus app fermée, repris par l'app à la réouverture. */
const PUSH_STASH = 'gsp-push-v1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/plan.js',
    './js/trend_pullback.js',
  './js/ui.js',
  './js/pwa.js',
  './js/analysis.js',
  './js/smc.js',
  './js/session.js',
  './js/alerts.js',
  './js/push.js',
  './js/news.js',
  './js/stats.js',
  './js/engine.js',
  './js/deriv.js',
  './js/trailing.js',
  './js/pullback_rejet.js',
  './js/pr_notify.js',
  './js/pr_forward.js',
  './js/confirmed.js',
  './js/lot_pro.js',
  './js/ema_avalement.js',
  './js/gold_sniper_breakout.js',
  './js/regime_arbiter.js',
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
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE && key !== PUSH_STASH).map((key) => caches.delete(key)),
      ),
    ).then(() => self.clients.claim()),
  );
});

/* Réseau d'abord : l'app se met à jour dès qu'elle est en ligne, et reste utilisable
   hors ligne grâce au cache. Le cache seul servait des fichiers périmés après mise à jour. */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        return response;
      })
      // ignoreSearch : index.html demande « js/app.js?v=29 », le cache garde « js/app.js ».
      .catch(() => caches.match(request, { ignoreSearch: true })
        .then((cached) => cached || caches.match('./index.html'))),
  );
});

self.addEventListener('push', (event) => {
  let payload = { title: 'GoldSniperPro', body: 'Nouveau signal XAUUSD.' };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    stashPush(payload).then(() =>
      self.registration.showNotification(payload.title, {
        body: payload.body,
        tag: payload.tag || 'gsp',
        icon: 'icons/icon-192.png',
        badge: 'icons/icon-192.png',
        vibrate: [120, 60, 120],
        data: { url: payload.url || './' },
      }),
    ),
  );
});

/** Dépose le signal structuré dans un cache : l'app le lit à la réouverture. */
async function stashPush(payload) {
  if (!payload || !payload.signal) return;
  try {
    const cache = await caches.open(PUSH_STASH);
    const url = new URL(`./__push__/${Date.now()}.json`, self.location.href);
    await cache.put(
      new Request(url.href),
      new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } }),
    );
  } catch {
    /* cache indisponible : la notification reste affichée */
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
