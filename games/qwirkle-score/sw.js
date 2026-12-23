const CACHE_NAME = 'qwirkle-score-264db33875ddbdd8207a95a8be34252203648608';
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

// Interception des requêtes : Cache-First (fichiers locaux + CDN cdnjs)
self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    event.respondWith(
        caches.match(request).then((cached) => {
            if (cached) return cached;

            return fetch(request).then((response) => {
                const url = new URL(request.url);
                const isLocal = url.origin === self.location.origin;
                const isAllowedCdn =
                    url.hostname === 'cdnjs.cloudflare.com' &&
                    (response.ok || response.type === 'opaque');

                if (isLocal || isAllowedCdn) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                }

                return response;
            });
        })
    );
});
