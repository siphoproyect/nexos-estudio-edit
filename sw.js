/* Llavero de Nexos - guarda la app en el teléfono para que abra sin internet */
const CACHE = "llavero-v1";
const ARCHIVOS = ["./", "./index.html", "./manifest.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  const BASE = new URL("./", self.location).pathname;
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  e.respondWith(
    caches.match(e.request).then((guardado) => {
      const red = fetch(e.request).then((r) => {
        if (r && r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
        return r;
      }).catch(() => guardado);
      return guardado || red;
    })
  );
});
