/* Service worker — landing em / e app em /app/, local-first, abre offline tipo StoK.
   Suba a versão do CACHE a cada publicação para o aparelho atualizar. */
const CACHE = "galeria-lenara-v11";
const ASSETS = [
  "./", "./index.html", "./landing.css", "./landing.js",
  "./app/", "./app/index.html",
  "./styles.css", "./app.js", "./art.js",
  "./firebase-config.js", "./firebase-sync.js",
  "./manifest.webmanifest",
  "./icons/icon.svg", "./icons/icon-192.svg",
  "./icons/icon-maskable-512.svg", "./icons/apple-touch-icon.svg",
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase/CDN: rede direta, sem cache
  if (req.mode === "navigate") {
    const isApp = url.pathname.includes("/app/");
    const fallback = isApp ? "./app/index.html" : "./index.html";
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(fallback, copy));
        return res;
      }).catch(() => caches.match(fallback))
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
