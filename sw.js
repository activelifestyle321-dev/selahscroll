const APP_CACHE = "selah-app-v29";
const CHAPTER_CACHE = "selah-chapters-v1";
const BIBLE_PACK_CACHE = "selah-bibles-v1";
const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./selah-study-modules.js",
  "./bible-timeline.json",
  "./bible-characters.json",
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
// bible-api.com's user-input route changes the body with these query keys.
// `translation` is what Ask Selah sends (`?translation=kjv|web|...`).
// `single_chapter_book_matching` changes "Jude 1" from one verse to the chapter.
// Chapter reads use /data/{translation}/{book}/{chapter} and have no query.
const BIBLE_CONTENT_QUERY_KEYS = ["translation", "single_chapter_book_matching"];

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

function matchOptionsFor(req) {
  const url = new URL(req.url);
  if (url.hostname === "bible-api.com") {
    for (let i = 0; i < BIBLE_CONTENT_QUERY_KEYS.length; i++) {
      if (url.searchParams.has(BIBLE_CONTENT_QUERY_KEYS[i])) return { ignoreSearch: false };
    }
  }
  return { ignoreSearch: true };
}

// Fetch, hand the response back as soon as headers arrive, then finish cache.put
// under the promise returned as `done` (wired to FetchEvent.waitUntil).
function revalidate(req, cacheName, allowOpaque) {
  let resolveResponse;
  const responseReady = new Promise((resolve) => {
    resolveResponse = resolve;
  });
  const done = (async () => {
    try {
      const res = await fetch(req);
      let copy = null;
      try {
        if (canStore(res, allowOpaque)) copy = res.clone();
      } catch (err) {}
      resolveResponse(res);
      if (copy) {
        const cache = await caches.open(cacheName);
        await cache.put(req, copy);
      }
    } catch (err) {
      resolveResponse(null);
    }
  })();
  return { responseReady, done };
}

async function staleWhileRevalidate(event, req, cacheName, allowOpaque) {
  const cache = await caches.open(cacheName);
  const matchOpts = matchOptionsFor(req);
  const cached = await cache.match(req, matchOpts);
  const pending = revalidate(req, cacheName, allowOpaque);
  try { event.waitUntil(pending.done); } catch (err) {}
  if (cached) return cached;
  const fresh = await pending.responseReady;
  if (fresh) return fresh;
  return cache.match(req, matchOpts);
}

async function cacheFirst(event, req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  const res = await fetch(req);
  let copy = null;
  try {
    if (canStore(res, false)) copy = res.clone();
  } catch (err) {}
  if (copy) {
    const writing = cache.put(req, copy).catch(() => {});
    try { event.waitUntil(writing); } catch (err) {}
  }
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
    e.respondWith(staleWhileRevalidate(e, req, CHAPTER_CACHE, false));
    return;
  }

  if (url.origin === self.location.origin && /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(url.pathname)) {
    e.respondWith(cacheFirst(e, req, APP_CACHE));
    return;
  }

  if (url.origin === self.location.origin || STATIC_HOSTS.has(url.hostname)) {
    e.respondWith(staleWhileRevalidate(e, req, APP_CACHE, STATIC_HOSTS.has(url.hostname)));
  }
});
