// オフラインでも使えるよう、読み込んだファイルをキャッシュする
const CACHE = 'pdf-editor-v1';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // ページ本体は最新を優先、オフライン時はキャッシュ
    e.respondWith(fetch(req).then((res) => {
      const c = res.clone();
      caches.open(CACHE).then((cache) => cache.put(req, c));
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) {
      const c = res.clone();
      caches.open(CACHE).then((cache) => cache.put(req, c));
    }
    return res;
  })));
});
