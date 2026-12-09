const cacheName = "filelog-shell-v3";
const shell = [
  "./", "./index.html", "./app.js",
  "./manifest.webmanifest?v=2", "./icon-192.png?v=2", "./icon-512.png?v=2"
];
const allowed = new Set(shell.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(shell.map(path => new Request(new URL(path, self.registration.scope), { cache: "reload" })))
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("filelog-shell-") && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.mode === "navigate" && request.url.startsWith(self.registration.scope)) {
    event.respondWith(fetch(request).catch(() => caches.open(cacheName).then(cache => cache.match("./index.html"))));
  } else if (allowed.has(request.url)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(request)).then(hit => hit || fetch(request)));
  }
});
