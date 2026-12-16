// sw.js — Hurtig & sikker PWA Service Worker til Kraft & Test-Lab (v70 — med Graceful Offline & CDN Runtime-Cache)
const APP_VERSION = "v70";
const CACHE_NAME = "force-spring-test-lab-v70";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./assets/pwa-icon.svg",
  "./assets/logo.svg",
  "./css/base.css?v=70",
  "./css/layout.css?v=70",
  "./css/components.css?v=70",
  "./css/charts.css?v=70",
  "./css/feedback-print.css?v=70",
  "./js/app.js?v=70",
  "./js/storage.js?v=70",
  "./js/acp-parser.js?v=70",
  "./js/charts-svg.js?v=70",
  "./js/cloud-sync.js?v=70",
  "./js/ipad-helper.js?v=70",
  "./js/focus-guard.js?v=70",
  "./js/qr-svg.js?v=70",
  "./js/dnd-sortable.js?v=70",
  "./js/ezejump-importer.js?v=70",
  "./js/tester-combo.js?v=70",
  "./js/tag-picker.js?v=70",
  "./js/forceplate-live.js?v=70",
  "./js/accupower-bridge.js?v=70",
  "./js/views/data-view.js?v=70",
  "./js/views/analysis-view.js?v=70",
  "./js/views/profile-view.js?v=70",
  "./js/views/overview-report-view.js?v=70",
  "./js/views/teams-floor-view.js?v=70",
  "./js/views/lab-analytics-view.js?v=70",
  "./js/views/tests-hub-view.js?v=70",
  "./js/views/users-view.js?v=70"
];

// Tilladte statiske CDN-biblioteker (SheetJS til .xlsx, html2canvas til PNG, og statiske Firebase SDK JS-moduler)
// NB: Aldrig Firestore API-trafik (firestore.googleapis.com), kun uforanderlige versionerede JS-biblioteker!
function isCacheableStaticCdn(url) {
  if (url.protocol !== "https:") return false;
  if (url.hostname === "cdn.sheetjs.com" && url.pathname.endsWith(".js")) return true;
  if (url.hostname === "cdn.jsdelivr.net" && url.pathname.includes("html2canvas")) return true;
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/") && url.pathname.endsWith(".js")) return true;
  return false;
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        ["./", "./index.html"].map((url) =>
          fetch(new Request(url, { cache: "reload" }))
            .then((resp) => (resp.ok ? cache.put(url, resp) : null))
            .catch(() => {})
        )
      ).then(() => {
        PRECACHE_ASSETS.slice(2).forEach((url) => {
          fetch(new Request(url, { cache: "reload" }))
            .then((resp) => (resp.ok ? cache.put(url, resp) : null))
            .catch(() => {});
        });
      });
    }).catch(() => {})
  );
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
  if (!/^https?:$/.test(url.protocol)) return;
  if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;

  // 1) Versionerede eksterne CDN-moduler (SheetJS, html2canvas, Firebase JS SDK): Cache-First med netværks-fallback
  if (url.origin !== self.location.origin) {
    if (!isCacheableStaticCdn(url)) return;
    event.respondWith(
      caches.match(req).then((cachedResp) => {
        if (cachedResp) return cachedResp;
        return fetch(req).then((netResp) => {
          if (netResp && (netResp.ok || netResp.type === "opaque")) {
            const copy = netResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return netResp;
        });
      })
    );
    return;
  }

  // 2) Egne app-filer (Network-First med garanteret Offline Cache-Fallback)
  const isHtmlNav = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
  const isAppAsset = url.pathname.endsWith(".js") || url.pathname.endsWith(".css");

  const networkPromise = isHtmlNav
    ? fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
    : (isAppAsset ? fetch(req.url, { cache: "no-cache", credentials: "same-origin" }) : fetch(req));

  event.respondWith(
    networkPromise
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
        return new Response("Offline — ressource ikke fundet i lokal PWA-cache.", {
          status: 503,
          statusText: "Offline",
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      })
  );
});
