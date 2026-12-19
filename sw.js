/* Service worker v42 — landing em / e app em /app/.
   HTML/JS/CSS: NETWORK-FIRST (rede primeiro; cache só como reserva
   offline), para tela antiga não prender o aparelho numa versão velha.
   Ícones/arte: cache-first. Suba a versão a cada publicação. */
const CACHE = "galeria-lenara-v42";
const ASSETS = [
  "./", "./index.html", "./landing.css?v=42", "./landing.js?v=42",
  "./app/", "./app/index.html",
  "./styles.css?v=42", "./app.js?v=42", "./art.js",
  "./firebase-config.js?v=42", "./firebase-sync.js?v=42",
  "./poesias.js?v=42", "./poesias.json",
  "./manifest.webmanifest",
  "./vendor/leaflet/leaflet.css", "./vendor/leaflet/leaflet.js",
  "./icons/icon.svg", "./icons/icon-192.svg",
  "./icons/icon-maskable-512.svg", "./icons/apple-touch-icon.svg",
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) =>
        fetch(u, { cache: "reload" })
          .then((res) => { if (res.ok) return c.put(u, res); })
          .catch(() => {})
      )))
      .then(() => self.skipWaiting())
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
function networkFirst(event, fallbackUrl) {
  const req = event.request;
  event.respondWith(
    fetch(req, { cache: "no-store" }).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(fallbackUrl || req, copy));
      }
      return res;
    }).catch(() =>
      caches.match(fallbackUrl || req, { ignoreSearch: true })
        .then((cached) => cached || caches.match(req, { ignoreSearch: true }))
    )
  );
}
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase/CDN: rede direta, sem cache
  if (req.mode === "navigate") {
    const isApp = url.pathname.includes("/app/");
    networkFirst(event, isApp ? "./app/index.html" : "./index.html");
    return;
  }
  if (/\.(?:html|js|css|webmanifest)$/i.test(url.pathname)) {
    networkFirst(event);
    return;
  }
  /* Ícones e arte: cache-first (não mudam entre versões). */
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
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
