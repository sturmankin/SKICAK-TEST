const CACHE = 'skicak-prague-3';
const assets = [
    'SKICAK-iPhone.html', 'zoom-test.html', 'comic-project.js?v=page-layout',
    'prague-map.js?v=3', 'prague-map.json', 'PRAGUE.PMD'
];
const urls = new Set(assets.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET' || !urls.has(event.request.url)) return;
    if (event.request.mode === 'navigate') {
        event.respondWith(fetch(event.request).catch(() => caches.open(CACHE).then(cache => cache.match(event.request))));
    } else {
        event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request)).then(cached => cached || fetch(event.request)));
    }
});
