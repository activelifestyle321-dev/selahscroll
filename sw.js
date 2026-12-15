const APP_CACHE = "selah-app-v11";
const CHAPTER_CACHE = "selah-chapters-v1";
const BIBLE_PACK_CACHE = "selah-bibles-v1";
const SHELL_FILES = ["./", "./index.html", "./manifest.json"];
const SHELL_HOSTS = new Set([
  self.location.hostname,
  "cdn.tailwindcss.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(APP_CACHE).then((cache) => cache.addAll(SHELL_FILES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  const keep = new Set([APP_CACHE, CHAPTER_CACHE, BIBLE_PACK_CACHE]);
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.hostname.endsWith(".workers.dev")) return;

  if (url.hostname === "bible-api.com") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            e.waitUntil(caches.open(CHAPTER_CACHE).then((c) => c.put(req, copy)));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  e.respondWith(
    fetch(req)
      .then((res) => {
        if ((res.ok || res.type === "opaque") && SHELL_HOSTS.has(url.hostname)) {
          const copy = res.clone();
          e.waitUntil(
            caches.open(APP_CACHE).then((c) => c.put(req, copy))
          );
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
