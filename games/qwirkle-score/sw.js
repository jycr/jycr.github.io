const CACHE_NAME = 'qwirkle-score-d1e09337a543394a0f68ef74aa65945b58ebfa0c';
const ASSETS = [
    './',
    './index.html',
    './styles/base.css',
    './styles/scoreboard.css',
    './styles/modals.css',
    './app.js',
    './state.js',
    './peer.js',
    './render.js',
    './qr.js',
    './sync-ui.js',
    './manifest.json',
    './apple-touch-icon.png',
    './icon-192.png',
    './icon-512.png',
    './icon.svg',
];

// Installation : mise en cache des fichiers locaux essentiels
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
    );
    self.skipWaiting();
});

// Activation : nettoyage des anciens caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        )
    );
    self.clients.claim();
});

// Les fichiers locaux sont rafraîchis depuis le réseau, avec le cache comme secours hors ligne.
self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin === self.location.origin) {
        event.respondWith(
            (async () => {
                let response;
                try {
                    response = await fetch(request, { cache: 'no-cache' });
                } catch (error) {
                    const cached = await caches.match(request);
                    if (cached) return cached;
                    throw error;
                }

                if (response.ok) {
                    const cache = await caches.open(CACHE_NAME);
                    await cache.put(request, response.clone());
                }
                return response;
            })()
        );
        return;
    }

    event.respondWith(
        caches.match(request).then((cached) => {
            if (cached) return cached;

            return fetch(request).then((response) => {
                const isAllowedCdn =
                    url.hostname === 'cdnjs.cloudflare.com' &&
                    (response.ok || response.type === 'opaque');

                if (isAllowedCdn) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                }

                return response;
            });
        })
    );
});
