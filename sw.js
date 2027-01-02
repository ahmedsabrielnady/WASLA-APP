const CACHE_NAME = "wasla-shell-v253";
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
  "./src/image-shrink.js",
  "./src/geo.js",
  "./src/search.js",
  "./src/assistant.js",
  "./src/main.js"
];

self.addEventListener("install", (event) => {
  // The new shell is fetched into its own cache and then waits. It never takes over a page that is
  // already open: taking over mid-session is what made the app reload under the person using it.
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener("activate", (event) => {
  // Only other versions are dropped, and this one is complete before we get here.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
});

// The page asks for the switch only when the person taps «حدّث» on the update line.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Never cache authentication, database, or other API traffic.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/rest/") || url.pathname.includes("/auth/")) return;

  // The document is network-first, so a deploy is visible on the next visit.
  if (request.mode === "navigate" || String(request.headers.get("accept") || "").includes("text/html")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match("./index.html")) || Response.error())
    );
    return;
  }

  // Everything else comes from the cache at once and is refreshed in the background: a returning
  // visitor pays no network wait, and the build that lands in the cache is the one the next visit uses.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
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
