// Офлайн-кеш оболонки застосунку. Змініть VERSION після оновлення файлів.
const VERSION = 'gerdan-v1';
const FILES = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/editor.js',
  'js/beads.js',
  'js/data.js',
  'js/store.js',
  'data/catalog.json',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Спершу мережа (щоб бачити свіжі зміни), кеш — якщо офлайн.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
