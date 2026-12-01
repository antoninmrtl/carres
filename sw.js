// Cache de l'app pour qu'elle s'ouvre même hors ligne.
// Réseau d'abord (pour recevoir les mises à jour), cache en secours.
const CACHE = "carres-v35";
const CDN = ["unpkg.com", "cdn.jsdelivr.net", "rsms.me"]; // icônes, confettis, police : gardés en cache pour le hors-ligne
const SHELL = ["./", "index.html", "app.js", "theme-glass.css", "theme-apple.css", "aliments.json", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (CDN.includes(url.hostname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })));
    return;
  }
  if (url.origin !== location.origin) return; // l API Claude passe directement
  e.respondWith(
    // "no-cache" : toujours revérifier auprès du serveur (sinon le cache HTTP de 10 min de GitHub Pages sert l ancienne version)
    fetch(new Request(e.request.url, { cache: "no-cache", credentials: "same-origin" }))
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request))
  );
});
