// sw.js — Sikker PWA Service Worker til Kraft & Test-Lab (v35)
const APP_VERSION = "v35";
const CACHE_NAME = "force-spring-test-lab-v35";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./assets/pwa-icon.svg",
  "./css/base.css?v=35",
  "./css/layout.css?v=35",
  "./css/components.css?v=35",
  "./css/charts.css?v=35",
  "./css/feedback-print.css?v=35",
  "./js/app.js?v=35",
  "./js/storage.js?v=35",
  "./js/acp-parser.js?v=35",
  "./js/charts-svg.js?v=35",
  "./js/cloud-sync.js?v=35",
  "./js/ipad-helper.js?v=35",
  "./js/focus-guard.js?v=35",
  "./js/qr-svg.js?v=35",
  "./js/dnd-sortable.js?v=35",
  "./js/ezejump-importer.js?v=35",
  "./js/tester-combo.js?v=35",
  "./js/forceplate-live.js?v=35",
  "./js/views/data-view.js?v=35",
  "./js/views/analysis-view.js?v=35",
  "./js/views/profile-view.js?v=35",
  "./js/views/overview-report-view.js?v=35",
  "./js/views/teams-floor-view.js?v=35",
  "./js/views/lab-analytics-view.js?v=35",
  "./js/views/tests-hub-view.js?v=35",
  "./js/views/users-view.js?v=35"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_ASSETS.map((url) =>
          fetch(new Request(url, { cache: "reload" }))
            .then((resp) => (resp.ok ? cache.put(url, resp) : null))
            .catch(() => {})
        )
      )
    ).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "GET_VERSION" && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: APP_VERSION, cacheName: CACHE_NAME });
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim()).then(async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({ type: "SW_ACTIVATED", version: APP_VERSION });
      }
    })
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req || req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin || !/^https?:$/.test(url.protocol)) return;
  if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;

  const isAppCode =
    req.mode === "navigate" ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".html");

  event.respondWith(
    fetch(isAppCode ? new Request(req, { cache: "no-cache" }) : req)
      .then((networkResp) => {
        if (networkResp && networkResp.ok && networkResp.type === "basic") {
          const copy = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return networkResp;
      })
      .catch(async () => {
        const exact = await caches.match(req);
        if (exact) return exact;
        const ignored = await caches.match(req, { ignoreSearch: true });
        if (ignored) return ignored;
        if (req.mode === "navigate") {
          const fallback = await caches.match("./index.html", { ignoreSearch: true });
          if (fallback) return fallback;
        }
        throw new Error("Offline");
      })
  );
});
