// Офлайн-кеш Gerdan. Файли збірки мають хеші в назвах, тому кешуємо їх під час роботи,
// а заздалегідь — лише оболонку. Змініть VERSION, щоб скинути старий кеш.
const VERSION = 'gerdan-v2';
const PRECACHE = ['./', 'index.html', 'manifest.webmanifest', 'data/catalog.json', 'icons/icon-192.png', 'icons/favicon-32.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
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
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html'))),
  );
});
