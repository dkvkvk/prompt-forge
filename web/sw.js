/* Pages stamps the shell revision with a digest of the complete release. */
const SHELL_REVISION = "1.0.0-dev";
const scope = self.registration.scope;
const cachePrefix = "prompt-forge-shell:" + scope + ":";
const cacheName = cachePrefix + SHELL_REVISION;
const shellFiles = [
  "./index.html",
  "./styles.css",
  "./store.js",
  "./prompt-engine.js",
  "./http-utils.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icon.svg"
];
const urlFor = (path) => new URL(path, scope).href;
const indexUrl = urlFor("index.html");
const shellUrls = new Set(shellFiles.map(urlFor));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll([...shellUrls].map((url) => new Request(url, { cache: "reload" })))
  ));
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const shellUrl = request.mode === "navigate" && url.href.startsWith(scope) ? indexUrl : url.href;
  if (!shellUrls.has(shellUrl)) return;
  event.respondWith(caches.open(cacheName)
    .then((cache) => cache.match(shellUrl))
    .then((hit) => hit || fetch(request)));
});
