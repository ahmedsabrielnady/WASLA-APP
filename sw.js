const CACHE_NAME = "wasla-shell-v249";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./styles-critical.css",
  "./styles-rest.css",
  "./styles-rest-loader.js",
  "./theme.js",
  "./manifest.webmanifest",
  "./assets/brand/icon-192.png",
  "./src/config.js",
  "./src/domain.js",
  "./src/supabase.js",
  "./src/operations.js",
  "./src/roadmap.js",
  "./src/crm.js",
  "./src/provider.js",
  "./src/push.js",
  "./src/image-shrink.js",
  "./src/geo.js",
  "./src/search.js",
  "./src/assistant.js",
  "./src/main.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Never cache authentication, database, or other API traffic.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/rest/") || url.pathname.includes("/auth/")) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        throw new Error("WASLA app shell resource unavailable offline");
      })
  );
});

// Web Push display. The payload carries the same one line the in-app alert shows; a payload that is
// missing or unreadable still shows a plain alert rather than nothing.
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (error) { data = {}; }
  const title = typeof data.title === "string" && data.title ? data.title : "وصلة";
  const body = typeof data.body === "string" && data.body ? data.body : "عندك إشعار جديد في وصلة";
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "./";
  const tag = typeof data.tag === "string" && data.tag ? data.tag : "wasla-generic";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: "./assets/brand/icon-192.png",
    badge: "./assets/brand/icon-192.png",
    tag,
    vibrate: [40, 60, 40],
    data: { url }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (!client.url.startsWith(self.registration.scope)) continue;
      if ("navigate" in client) { try { await client.navigate(target); } catch (error) { /* keep the open page */ } }
      if ("focus" in client) return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});
