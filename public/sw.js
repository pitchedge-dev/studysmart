/* StudySMART service worker — Wave 84 offline saved guides.
 *
 * Deploy safety rules (do not weaken):
 *  - Versioned caches; activate deletes every older StudySMART cache.
 *  - HTML navigations are NETWORK-FIRST: a new deploy is picked up
 *    immediately when online. The cached shell is only an offline
 *    fallback.
 *  - /api/ and auth are NEVER cached (network only).
 *  - Only immutable /_next/static/ assets are cache-first.
 * Bump SW_VERSION on any change to this file.
 */
const SW_VERSION = "v2";
const SHELL_CACHE = `studysmart-shell-${SW_VERSION}`;
const STATIC_CACHE = `studysmart-static-${SW_VERSION}`;
const SHELL_URLS = ["/", "/offline"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("studysmart-") &&
                key !== SHELL_CACHE &&
                key !== STATIC_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API/auth: network only, never cached, never faked offline.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && SHELL_URLS.includes(url.pathname)) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(url.pathname, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match(url.pathname)) ||
            (await cache.match("/offline")) ||
            (await cache.match("/")) ||
            new Response("You are offline and this page was not saved.", {
              status: 503,
              headers: { "Content-Type": "text/plain" },
            })
          );
        }),
    );
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});

/* Wave 112 — Web Push + notification clicks (all browsers that
 * support the Push API; iOS requires the installed PWA). */
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {
    data = { title: "StudySMART", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "StudySMART";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/api/og?title=StudySMART",
      badge: "/api/og?title=StudySMART",
      tag: data.tag || "studysmart",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ("focus" in client) {
            client.navigate(url).catch(() => undefined);
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      }),
  );
});
