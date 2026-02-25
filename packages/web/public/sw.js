/**
 * Orbis Service Worker — Enables PWA install + offline shell.
 *
 * Strategy: Network-first for API calls, cache-first for static assets.
 * This allows the app to be "installed" as a standalone window on desktop.
 */

const CACHE_NAME = "orbis-v1";
const STATIC_ASSETS = [
    "/",
    "/manifest.json",
];

// Install: pre-cache the app shell
self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)),
    );
    self.skipWaiting();
});

// Activate: clean up old caches
self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
        ),
    );
    self.clients.claim();
});

// Fetch: network-first for API, cache-first for static
self.addEventListener("fetch", (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET, WebSocket, and API requests
    if (request.method !== "GET") return;
    if (url.pathname.startsWith("/api/")) return;
    if (url.pathname.startsWith("/ws")) return;
    if (url.pathname.startsWith("/voice")) return;

    event.respondWith(
        caches.match(request).then((cached) => {
            const fetched = fetch(request).then((response) => {
                // Cache successful responses for static assets
                if (response.ok && url.origin === self.location.origin) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
                }
                return response;
            }).catch(() => {
                // Network unavailable — return cached version or a clean 503
                if (cached) return cached;
                return new Response("Service Unavailable", {
                    status: 503,
                    statusText: "Service Unavailable",
                    headers: { "Content-Type": "text/plain" },
                });
            });

            // Return cached version immediately, update in background
            return cached || fetched;
        }),
    );
});
