const CACHE_NAME = "wasla-shell-v24";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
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
    fetch(request, { cache: "no-store" })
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

// Web Push display. The text is fixed and generic on purpose: the payload is never read or shown, so a push can never carry health detail.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("وصلة", {
    body: "عندك إشعار جديد في وصلة",
    icon: "./assets/brand/icon-192.png",
    tag: "wasla-generic",
    vibrate: [40, 60, 40],
    data: { url: "./" }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) if ("focus" in client) return client.focus();
      return self.clients.openWindow("./");
    })
  );
});
