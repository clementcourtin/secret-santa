// Pensez à changer ce numéro à chaque mise en ligne d'une nouvelle version
const CACHE_NAME = 'swapit-cache-v16';

// Chemins relatifs : fonctionnent à la racine d'un domaine comme dans un sous-dossier
const urlsToCache = [
  './',
  './index.html',
  './style.css',
  './tirage.html',
  './tirage-page.js',
  './data.js',
  './home.js',
  './tirage.js',
  './recap.js',
  './live.html',
  './live.js',
  './live-backend.js',
  './firebase-config.js',
  './vendor/firebase.js',
  './vendor/qrcode.js',
  './about.html',
  './privacy.html',
  './manifest.json',
  './apple-touch-icon.png',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './splash-1170x2532.png',
  './fonts/young-serif-400.woff2',
  './fonts/figtree-400.woff2',
  './fonts/figtree-600.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache))
      .then(() => self.skipWaiting())
  );
});

// Supprime les anciens caches (dont swapit-cache-v1)
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// Réseau d'abord (pour toujours avoir la dernière version), cache si hors ligne
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
