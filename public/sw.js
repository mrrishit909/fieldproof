// App shell cache so FieldProof opens with no signal. It never caches /api/*: job data lives in IndexedDB,
// and unsent work lives in the IndexedDB queue. There is no Background Sync here (iOS Safari has none):
// the page itself synchronizes while it is open.
const CACHE = "fieldproof-shell-v1";
const FONTS = ["atkinson-hyperlegible-next-latin-400-normal", "atkinson-hyperlegible-next-latin-600-normal", "atkinson-hyperlegible-next-latin-700-normal",
  "barlow-condensed-latin-600-normal", "barlow-condensed-latin-700-normal"].map((f) => `/fonts/${f}.woff2`);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const shell = await fetch("/", { cache: "no-store" });
    const html = await shell.clone().text();
    await cache.put("/", shell);
    // The shell names its own hashed script and stylesheet; cache exactly those.
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    await cache.addAll([...new Set([...assets, ...FONTS, "/favicon.svg", "/manifest.webmanifest", "/icons/icon-192.png"])]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    // Network first, so a new release is picked up; the cached shell answers when there is no signal.
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put("/", res.clone());
        return res;
      } catch {
        return (await caches.match("/")) ?? Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
    return res;
  })());
});
