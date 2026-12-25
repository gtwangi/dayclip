/* 하루 3초 — Service Worker (cache-first, 오프라인 동작) */
const CACHE = 'dayclip-v4';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './db.js',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      /* cache: 'reload' — 새 버전 설치 시 HTTP 캐시의 옛 파일을 쓰지 않고 네트워크에서 새로 받는다 */
      .then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const oldKeys = keys.filter((k) => k !== CACHE);
    const hadOld = oldKeys.length > 0;
    await Promise.all(oldKeys.map((k) => caches.delete(k)));
    await self.clients.claim();
    if (hadOld) {
      /* 구버전 캐시(v3 이하)에서 올라온 페이지는 바로 새 버전을 모른 채 열려 있으므로
       * 활성화가 끝난 뒤 열린 창을 새 버전으로 새로고침한다.
       * (activate 안에서 await navigate 하면 같은 SW 의 fetch 와 얽혀 멈출 수 있어
       *  활성화 완료 뒤로 미룬다) */
      setTimeout(async () => {
        try {
          const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          wins.forEach((c) => {
            try { c.navigate(c.url).catch(() => {}); } catch (_) {}
          });
        } catch (_) {}
      }, 80);
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 외부 요청은 개입하지 않음

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => {
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});
