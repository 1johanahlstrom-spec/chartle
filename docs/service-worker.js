// Skalversionen MÅSTE matcha ?v= i index.html. tests/test_contract.py vaktar
// att de inte glider isär — en glömd bump är annars osynlig tills någon kör
// gammal kod mot ett nytt API.
//
// Cachen är delad i två: SHELL_CACHE förnyas vid varje frontend-deploy, medan
// ASSET_CACHE behåller oföränderliga pussel och ikoner mellan deployer.
const SHELL_CACHE = "chartle-shell-v14";
const ASSET_CACHE = "chartle-assets-v1";
const MAX_CACHED_PUZZLES = 100;
const TRIM_EVERY_N_CACHES = 20;
let cachedPuzzlesSinceTrim = 0;
const APP_SHELL = [
  "./",
  "style.css?v=14",
  "config.js?v=14",
  "indicators.js?v=14",
  "game.js?v=14",
  "storage.js?v=14",
  "chart.js?v=14",
  "sound.js?v=14",
  "sharecard.js?v=14",
  "app.js?v=14",
  "pwa.js?v=14",
  "manifest.webmanifest",
];
const STATIC_ASSETS = [
  "favicon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-192.png",
  "icon-maskable-512.png",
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
      return response;
    }
    // Under en deploy/omstart kan Caddy svara 502/503/504 — serva hellre
    // cachat skal än en felsida.
    if (response.status >= 500) {
      const cached = await caches.match(cacheKey);
      if (cached) return cached;
    }
    return response;
  } catch (error) {
    const cached = await caches.match(cacheKey);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName, isPuzzle = false) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone()).catch(() => {});
    if (isPuzzle) {
      cachedPuzzlesSinceTrim += 1;
      if (cachedPuzzlesSinceTrim >= TRIM_EVERY_N_CACHES) {
        cachedPuzzlesSinceTrim = 0;
        trimAssetCache().catch(() => {});
      }
    }
  }
  return response;
}

async function precacheMissing(cacheName, urls) {
  const cache = await caches.open(cacheName);
  await Promise.allSettled(urls.map(async (url) => {
    if (await cache.match(url)) return;
    await cache.add(url);
  }));
}

async function trimAssetCache(keepVersionByDir = null) {
  const cache = await caches.open(ASSET_CACHE);
  const requests = await cache.keys();
  const puzzles = [];
  const toDelete = [];
  for (const req of requests) {
    const url = new URL(req.url);
    if (!PUZZLE_PATH.test(url.pathname)) continue;
    const dir = url.pathname.split("/")[1];
    const expectedVersion = keepVersionByDir?.get(dir);
    if (expectedVersion && url.search !== expectedVersion) {
      toDelete.push(req);
    } else {
      puzzles.push(req);
    }
  }
  if (puzzles.length > MAX_CACHED_PUZZLES) {
    toDelete.push(...puzzles.slice(0, puzzles.length - MAX_CACHED_PUZZLES));
  }
  await Promise.allSettled(toDelete.map((req) => cache.delete(req)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(Promise.all([
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL)),
    precacheMissing(ASSET_CACHE, STATIC_ASSETS),
  ]));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(() => trimAssetCache())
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
    event.respondWith(cacheFirst(request, ASSET_CACHE, true));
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
  const versionByDir = new Map();
  const urls = event.data.urls.flatMap((raw) => {
    try {
      const url = new URL(raw, scope);
      // Query-strängen (pusselsetets version) behålls med flit: annars
      // förhämtas en annan URL än app.js faktiskt hämtar.
      if (url.origin === scope.origin && PUZZLE_PATH.test(url.pathname)) {
        const dir = url.pathname.split("/")[1];
        if (url.search) versionByDir.set(dir, url.search);
        return [url.href];
      }
      return [];
    } catch {
      return [];
    }
  });
  // Hämta bara pussel som inte redan ligger i cachen, och rensa äldre versioner.
  event.waitUntil(
    precacheMissing(ASSET_CACHE, urls).then(() => trimAssetCache(versionByDir))
  );
});
