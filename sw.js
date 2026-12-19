/* Service worker v2 — offline tipo StoK.
   Suba a versão do CACHE a cada publicação para o aparelho atualizar. */
const CACHE = "galeria-lenara-v4";
const MEDIA_CACHE = "galeria-lenara-media-v4";
const ASSETS = [
  "./", "./index.html", "./styles.css", "./app.js",
  "./firebase-config.js", "./manifest.webmanifest",
  "./icons/icon.svg", "./icons/icon-192.svg",
  "./icons/icon-maskable-512.svg", "./icons/apple-touch-icon.svg",
"./art.js",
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
        keys.filter((k) => k !== CACHE && k !== MEDIA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isFirebaseApi = url.hostname.includes("firestore") ||
    url.hostname.includes("identitytoolkit") || url.hostname.includes("securetoken");
  if (isFirebaseApi) return; // dados/auth sempre rede
  // Imagens/vídeos remotos (Storage): cache p/ ver offline
  if (req.destination === "image" || req.destination === "video" ||
      url.hostname.includes("firebasestorage")) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req).then((res) => {
          if (res.ok || res.type === "opaque") cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
    return;
  }
  if (url.hostname.includes("gstatic")) return; // SDK Firebase
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
        return res;
      }).catch(() => caches.match("./index.html"))
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res.ok && url.origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
