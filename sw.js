/*
 * Forge service worker: the app always opens from the copy saved on the device,
 * so it works with no internet and even if the host is down.
 * When online, a newer version is saved in the background and shows on the next open.
 */
const CACHE = 'forge-shell-v2';
const EXTRAS = [
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

const INDEX = new URL('./index.html', self.location).href;

async function fetchOk(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response;
}

/** Save a hashed asset once; its name changes whenever its content does. */
async function saveAsset(cache, url) {
  const cached = await cache.match(url);
  if (cached) return cached;
  const response = await fetchOk(url);
  await cache.put(url, response.clone());
  return response;
}

/** Save the page's scripts, styles and fonts first, and the page itself last. */
async function saveShell() {
  const cache = await caches.open(CACHE);
  const page = await fetchOk(INDEX, { cache: 'no-cache' });
  const html = await page.clone().text();
  // Wi-Fi login or block pages also answer 200: never save one as the app.
  if (!html.includes('id="root"')) throw new Error('Not the Forge page');

  const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => new URL(m[1], INDEX).href);
  await Promise.all(
    assets.map(async (url) => {
      const response = await saveAsset(cache, url);
      if (!url.endsWith('.css')) return;
      const css = await response.text();
      const fonts = [...css.matchAll(/url\(["']?(?!data:)([^"')]+)["']?\)/g)].map((m) => new URL(m[1], url).href);
      await Promise.all(fonts.map((font) => saveAsset(cache, font)));
    })
  );
  await cache.put(INDEX, page);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(EXTRAS))
      .then(saveShell)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // Other apps on the same host keep their own caches.
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('forge-shell-') && key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(caches.match(INDEX).then((cached) => cached || fetch(request)));
    event.waitUntil(saveShell().catch(() => {}));
    return;
  }

  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});
