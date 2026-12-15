const APP_CACHE = "selah-app-v13";
const CHAPTER_CACHE = "selah-chapters-v1";
const BIBLE_PACK_CACHE = "selah-bibles-v1";
const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./images/creation.jpg",
  "./images/desert.jpg",
  "./images/temple.jpg",
  "./images/night.jpg",
  "./images/scroll.jpg",
  "./images/olive.jpg",
  "./images/sea.jpg",
  "./images/clouds.jpg"
];
const STATIC_HOSTS = new Set([
  "cdn.tailwindcss.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "www.gstatic.com"
]);

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    await Promise.all(SHELL_FILES.map(async (path) => {
      try { await cache.add(path); } catch (err) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  const keep = new Set([APP_CACHE, CHAPTER_CACHE, BIBLE_PACK_CACHE]);
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isPrivateHost(hostname) {
  if (hostname.endsWith(".workers.dev")) return true;
  if (hostname.endsWith(".googleapis.com") && hostname !== "fonts.googleapis.com") return true;
  if (hostname.endsWith(".google.com")) return true;
  if (hostname.endsWith(".firebaseio.com")) return true;
  if (hostname.endsWith(".cloudfunctions.net")) return true;
  if (hostname === "paypal.com" || hostname.endsWith(".paypal.com")) return true;
  if (hostname.endsWith("wikipedia.org")) return true;
  if (hostname === "raw.githubusercontent.com") return true;
  return false;
}

function canStore(res, allowOpaque) {
  if (!res) return false;
  if (res.ok && (res.type === "basic" || res.type === "cors")) return true;
  return allowOpaque && res.type === "opaque";
}

async function staleWhileRevalidate(req, cacheName, allowOpaque) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true });
  const refreshing = fetch(req).then((res) => {
    if (canStore(res, allowOpaque)) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  if (cached) return cached;
  const res = await refreshing;
  if (res) return res;
  return cache.match(req);
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  const res = await fetch(req);
  if (canStore(res, false)) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.pathname.endsWith("/sw.js")) return;
  if (isPrivateHost(url.hostname)) return;

  if (url.hostname === "bible-api.com") {
    e.respondWith(staleWhileRevalidate(req, CHAPTER_CACHE, false));
    return;
  }

  if (url.origin === self.location.origin && /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(url.pathname)) {
    e.respondWith(cacheFirst(req, APP_CACHE));
    return;
  }

  if (url.origin === self.location.origin || STATIC_HOSTS.has(url.hostname)) {
    e.respondWith(staleWhileRevalidate(req, APP_CACHE, STATIC_HOSTS.has(url.hostname)));
  }
});
