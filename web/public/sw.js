// The bundle and the shell are precached at install; then cache-first for hashed `_next/static/**`, network-first for the shell, one cache per build, plus the share target and the isolation headers.

const CACHE_PREFIX = 'exposurebuddy-';

// Each build registers `sw.js?build=<id>`; an old build's HTML still registers plain `sw.js`.
function cacheNameFor(search) {
  const build = new URLSearchParams(search).get('build') ?? 'unversioned';
  return `${CACHE_PREFIX}${build}`;
}

const CACHE_NAME = cacheNameFor(self.location.search);

// Files that change rarely outlive builds in a cache of their own; bump the number when a file in public/ml/ or the runtime changes, not for a new one.
const ML_CACHE_NAME = `${CACHE_PREFIX}ml-3`;

// exposure/sharedPhotos.ts reads and empties this cache; its name and sharedPhotoUrl's shape are that module's contract.
const SHARED_PHOTOS_CACHE = `${CACHE_PREFIX}shared-photos`;

// site.webmanifest's share_target: `action` (relative to the scope) and the files param's `name`.
const SHARE_TARGET_PATH = 'share-target/';
const SHARE_FILES_FIELD = 'photos';

// The prefix spares other sites' caches: every project page of an account shares one github.io origin.
function isStaleCache(key, current) {
  return (
    key.startsWith(CACHE_PREFIX) &&
    key !== current &&
    key !== ML_CACHE_NAME &&
    key !== SHARED_PHOTOS_CACHE
  );
}

function isHashedStaticAsset(pathname) {
  return pathname.includes('/_next/static/');
}

// Fetched only when a model is first needed (people, movers, the learned fill), then kept: that is what lets them work offline.
function isMlAsset(pathname) {
  return pathname.includes('/ml/');
}

// The shell is the pages, the manifest and the logo the header draws; the icons are only for the installer.
function isAppShellRequest(pathname, mode) {
  return (
    mode === 'navigate' ||
    pathname.endsWith('/site.webmanifest') ||
    pathname.endsWith('/logo.svg')
  );
}

function isShareTargetRequest(url, method, scope) {
  return method === 'POST' && url === new URL(SHARE_TARGET_PATH, scope).href;
}

// encodeURIComponent leaves `.` and `..` alone, and a URL would resolve them away as path segments.
function sharedPhotoUrl(scope, index, name) {
  const usable = name.replace(/\./g, '') === '' ? `shared-${index}` : name;
  return new URL(`shared-photo/${index}/${encodeURIComponent(usable)}`, scope)
    .href;
}

async function storeSharedPhotos(files, scope) {
  // An earlier share the page never took is replaced, so the page takes exactly this one.
  await caches.delete(SHARED_PHOTOS_CACHE);
  if (files.length === 0) return;
  const cache = await caches.open(SHARED_PHOTOS_CACHE);
  try {
    await Promise.all(
      files.map((file, index) =>
        cache.put(sharedPhotoUrl(scope, index, file.name), new Response(file)),
      ),
    );
  } catch (error) {
    // Never half-stored (a full disk, say): the page finds nothing rather than part of the burst.
    console.error('Storing the shared photos failed:', error);
    await caches.delete(SHARED_PHOTOS_CACHE);
  }
}

// Every file is kept, an image or not: the picker refuses, dedupes and caps them as it does a chosen file.
function sharedFilesOf(form) {
  // A file field with nothing chosen still sends one empty, nameless part.
  return form
    .getAll(SHARE_FILES_FIELD)
    .filter((value) => typeof value !== 'string' && value.size > 0);
}

async function receiveShare(request, scope) {
  const files = await request.formData().then(sharedFilesOf, () => []);
  await storeSharedPhotos(files, scope);
  // 303: the browser follows a POST's redirect with a GET, so a reload never posts the share again.
  return Response.redirect(new URL('./?shared=1', scope).href, 303);
}

// The headers GitHub Pages cannot send, on every page and worker script: with both, the browser hands out the shared memory Wasm threads need.
function isolated(response) {
  // An opaque redirect or a network error (status 0) cannot be rebuilt; the browser handles it as it came.
  if (response.status === 0) return response;
  const headers = new Headers(response.headers);
  // Every later version must keep both: without them Chromium and Firefox refuse an open isolated page any new worker.
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  // The copy also takes the request's URL; a cached one lost the `#params=` fragment Turbopack's worker chunk boots from.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// `stored` settles once a downloaded copy is in the cache, or could not be put there; it never rejects.
async function cacheFirst(request, cacheName = CACHE_NAME) {
  const cached = await caches.match(request);
  if (cached) return { response: cached, stored: Promise.resolve() };
  const response = await fetch(request);
  if (!response.ok) return { response, stored: Promise.resolve() };
  const cache = await caches.open(cacheName);
  const stored = cache
    .put(request, response.clone())
    .catch((error) => console.warn(`Caching ${request.url} failed:`, error));
  return { response, stored };
}

// The unfinished download per model file: two workers open the model at once, and the second takes the first's copy instead of downloading its own.
const mlTurns = new Map();
// A download that takes longer may be stalled or abandoned, and the browser fails a request left without an answer for minutes.
const ML_TURN_LIMIT_MS = 20_000;

function mlAsset(request) {
  const { url } = request;
  const before = mlTurns.get(url);
  const limit = () =>
    new Promise((resolve) => setTimeout(resolve, ML_TURN_LIMIT_MS));
  const myTurn = before ? Promise.race([before, limit()]) : Promise.resolve();
  const answer = myTurn.then(() => cacheFirst(request, ML_CACHE_NAME));
  // A file that could not be fetched or stored leaves the turn to the next request, which tries for itself.
  const turn = answer
    .then(
      ({ stored }) => stored,
      () => {},
    )
    .then(() => {
      if (mlTurns.get(url) === turn) mlTurns.delete(url);
    });
  mlTurns.set(url, turn);
  return answer.then(({ response }) => response);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) void cache.put(request, response.clone());
    return response;
  } catch (error) {
    // Offline: the last shell this build served, so the app still opens; under any query, as after a share's `?shared=1`.
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw error;
  }
}

// Written by scripts/precache-manifest.mjs after `next build`: the hashed bundle, which only a manifest can name.
const PRECACHE_MANIFEST = 'precache.json';

// The build query is a cache buster: a CDN copy of an older manifest would name chunks this build no longer has.
function manifestUrl(scope, search) {
  return new URL(`${PRECACHE_MANIFEST}${search}`, scope).href;
}

// Both pages, the manifest and the logo first, then the bundle; every entry resolved against the scope.
function precacheUrls(scope, manifest) {
  // With its slash: a redirected entry could not answer a navigation.
  const shell = ['./', 'privacy/', 'site.webmanifest', 'logo.svg'];
  return [...shell, ...manifest].map((path) => new URL(path, scope).href);
}

async function fetchManifest(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const manifest = await response.json();
  if (!Array.isArray(manifest)) throw new Error(`${url} is not a list`);
  return manifest;
}

async function precache() {
  const { scope } = self.registration;
  const manifest = await fetchManifest(
    manifestUrl(scope, self.location.search),
  );
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(precacheUrls(scope, manifest));
}

self.addEventListener('install', (event) => {
  // Pages already serves only the new build, so waiting for old tabs to close protects nothing.
  self.skipWaiting();
  event.waitUntil(
    precache().catch((error) => {
      // `next dev` serves no manifest; the fetch strategies below fill the cache on demand instead.
      console.warn(
        'Precaching skipped, the app caches itself as it is used:',
        error,
      );
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => isStaleCache(key, CACHE_NAME))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { scope } = self.registration;
  if (isShareTargetRequest(request.url, request.method, scope)) {
    event.respondWith(receiveShare(request, scope));
    return;
  }
  // A GET is the only method either strategy below is safe to apply to.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isHashedStaticAsset(url.pathname)) {
    event.respondWith(
      cacheFirst(request).then(({ response }) => isolated(response)),
    );
  } else if (isMlAsset(url.pathname)) {
    event.respondWith(mlAsset(request).then(isolated));
  } else if (isAppShellRequest(url.pathname, request.mode)) {
    event.respondWith(networkFirst(request).then(isolated));
  }
});
