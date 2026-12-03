// Buddy service worker: makes "Add to Home Screen" work and shows a friendly page away from home.
// Network first for everything (so new versions arrive straight away); the cache is only a fallback.
// /api is never cached. Away from home Traefik may answer 403 (LAN only) instead of failing: that also shows the offline page.
const V = "buddy-0.3.1", SHELL = ["offline.html", "static/icons/icon-192.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then(r => (r.status === 403 || r.status >= 500) ? caches.match("offline.html") : r)
      .catch(() => caches.match("offline.html")));
    return;
  }
  e.respondWith(fetch(e.request).then(r => { if (r.ok && u.pathname.startsWith("/static/")) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request)));
});
