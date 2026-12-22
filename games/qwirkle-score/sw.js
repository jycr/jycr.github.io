const CACHE_NAME = 'qwirkle-score-v1';
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './state.js',
    './render.js',
    './peer.js',
    './manifest.json',
];

// Installation : mise en cache des fichiers essentiels
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
    );
    self.skipWaiting();
});

// Activation : nettoyage des anciens caches si CACHE_NAME change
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

// Interception des requêtes (cache-first pour les fichiers locaux)
self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    // Ne met en cache que les ressources de la même origine (ignore PeerJS / CDN)
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(request).then((cached) => cached || fetch(request))
    );
});
