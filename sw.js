/* Service worker v56 — landing em / e app em /app/.
   HTML/JS/CSS: NETWORK-FIRST (rede primeiro; cache só como reserva
   offline), para tela antiga não prender o aparelho numa versão velha.
   Ícones/arte: cache-first. Suba a versão a cada publicação. */
const CACHE = "galeria-lenara-v56";
const ASSETS = [
  "./", "./index.html", "./landing.css?v=56", "./landing.js?v=56",
  "./app/", "./app/index.html",
  "./styles.css?v=56", "./app.js?v=56", "./art.js",
  "./camera.js?v=56", "./camera-fx.js?v=56",
  "./firebase-config.js?v=56", "./firebase-sync.js?v=56",
  "./manifest.webmanifest?v=56",
  "./icons/icon-192.png?v=56", "./icons/icon-512.png?v=56",
  "./icons/icon-maskable-512.png?v=56", "./icons/apple-touch-icon.png?v=56",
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
  const cachedP = caches.match(fallbackUrl || req, { ignoreSearch: true });
  event.respondWith(Promise.race([
    fetch(req, { cache: "no-store" }).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(fallbackUrl || req, copy));
      }
      return res;
    }).catch(() => cachedP.then((c) => c || caches.match(req, { ignoreSearch: true }))),
    new Promise((resolve) => setTimeout(() => cachedP.then((c) => { if (c) resolve(c); }), 2500))
  ]));
}
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./app/";
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) return c.focus(); }
    return clients.openWindow(url);
  }));
});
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
