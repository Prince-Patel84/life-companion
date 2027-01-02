/*
 * Life Companion — Offline Shell Service Worker (Issue #23)
 * Caches only the static PWA shell. Private /api/* and /auth/* requests are
 * strictly network-only so personal data is never persisted in Cache Storage.
 */

const CACHE_NAME = "life-companion-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/theme.css",
  "/app.js",
  "/live.js",
  "/manifest.webmanifest",
  "/icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).catch(() => caches.match("/index.html")),
    ),
  );
});
