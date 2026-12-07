// Skalversionen MÅSTE matcha ?v= i index.html. tests/test_contract.py vaktar
// att de inte glider isär — en glömd bump är annars osynlig tills någon kör
// gammal kod mot ett nytt API.
//
// Cachen är delad i två: SHELL_CACHE förnyas vid varje frontend-deploy, medan
// ASSET_CACHE behåller oföränderliga pussel och ikoner mellan deployer.
const SHELL_CACHE = "chartle-shell-v11";
const ASSET_CACHE = "chartle-assets-v1";
const APP_SHELL = [
  "./",
  "style.css?v=11",
  "config.js?v=11",
  "game.js?v=11",
  "chart.js?v=11",
  "storage.js?v=11",
  "app.js?v=11",
  "pwa.js?v=11",
  "favicon.svg",
  "icon-192.png",
  "icon-512.png",
  "manifest.webmanifest",
];

const PUZZLE_PATH = /^\/puzzles(?:-v\d+)?\/\d+\.json$/;

async function networkFirst(request, cacheName, cacheKey = request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      // En full kvot ska inte göra ett lyckat nätvarv till ett fel — spelet
      // fungerar även om just den här filen inte kunde sparas offline.
      await cache.put(cacheKey, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = await caches.match(cacheKey);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // HTML hämtas från nätet först så en deploy syns direkt. Svaret lagras
  // alltid under "./" så att övningslänkar (?p=N) inte fyller cachen med
  // hundratals dubbletter av samma index.html.
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, SHELL_CACHE, "./").catch(() => caches.match("./")));
    return;
  }

  // Pussel är oföränderliga under sin versions-URL (?v=, se game.js) och kan
  // därför cachas separat så att de överlever vanliga frontend-deployer.
  if (PUZZLE_PATH.test(url.pathname)) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
    return;
  }

  // Egen kod får ALDRIG serveras cache-first: då fortsätter en installerad app
  // att köra förra deployens app.js fast Caddy svarar no-cache. Nätet först,
  // cachen bara som reserv när nätet är borta.
  if (/\.(?:js|css)$/.test(url.pathname) || url.pathname === "/manifest.webmanifest") {
    event.respondWith(networkFirst(request, SHELL_CACHE));
    return;
  }

  // Ikoner, favicon och annat statiskt.
  event.respondWith(cacheFirst(request, ASSET_CACHE));
});

// Klienten skickar dagens fem URL:er efter registrering. Då går hela dagens
// spel att slutföra offline, inte bara de rundor som redan hunnit öppnas.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_PUZZLES" || !Array.isArray(event.data.urls)) return;
  const scope = new URL(self.registration.scope);
  const urls = event.data.urls.flatMap((raw) => {
    try {
      const url = new URL(raw, scope);
      // Query-strängen (pusselsetets version) behålls med flit: annars
      // förhämtas en annan URL än app.js faktiskt hämtar.
      return url.origin === scope.origin && PUZZLE_PATH.test(url.pathname)
        ? [url.href]
        : [];
    } catch {
      return [];
    }
  });
  // Ett trasigt pussel får inte hindra de övriga fyra från att bli offlinebara.
  event.waitUntil(caches.open(ASSET_CACHE).then((cache) =>
    Promise.allSettled(urls.map((url) => cache.add(url)))));
});
