/* global BUILD_CACHE, BUILD_FILES */
const cacheName = BUILD_CACHE;
const shell = BUILD_FILES;
const assets = new Set(shell);
const scope = self;

scope.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(shell.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => scope.skipWaiting()),
  );
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith("budget-shell-") && key !== cacheName)
              .map((key) => caches.delete(key)),
          ),
        ),
      scope.clients.claim(),
    ]),
  );
});

scope.addEventListener("message", (event) => {
  if (event.data?.type === "budget-check-shell" && !assets.has(event.data.script)) {
    event.source?.postMessage("budget-update-ready");
  }
});

async function navigation(request) {
  const online = await fetch(request, { cache: "no-cache" }).catch(() => undefined);
  if (online?.ok) return online;
  const cached = await caches.match("/index.html", { cacheName });
  return cached ?? online ?? Response.error();
}

scope.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.location.origin) return;
  if (request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname)) {
    event.respondWith(navigation(request));
  } else if (assets.has(url.pathname)) {
    event.respondWith(
      caches
        .open(cacheName)
        .then(async (cache) => (await cache.match(url.pathname)) ?? fetch(request)),
    );
  }
});
