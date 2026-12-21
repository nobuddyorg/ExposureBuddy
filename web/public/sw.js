// The bundle and the shell are precached at install; then cache-first for hashed `_next/static/**`, network-first for the shell, one cache per build, plus the share target.

const CACHE_PREFIX = 'exposurebuddy-';

// Each build registers `sw.js?build=<id>`; an old build's HTML still registers plain `sw.js`.
function cacheNameFor(search) {
  const build = new URLSearchParams(search).get('build') ?? 'unversioned';
  return `${CACHE_PREFIX}${build}`;
}

const CACHE_NAME = cacheNameFor(self.location.search);

// 141 MB that change rarely outlive builds in a cache of their own; bump the number when a file in public/ml/ changes, not for a new one.
const ML_CACHE_NAME = `${CACHE_PREFIX}ml-2`;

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

// The shell is the page, the manifest and the logo the header draws; the icons are only for the installer.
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

async function cacheFirst(request, cacheName = CACHE_NAME) {
  const cached = await caches.match(request);
  // A copy takes the request's URL; the stored one lost the `#params=` fragment Turbopack's worker chunk boots from.
  if (cached) return new Response(cached.body, cached);
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    void cache.put(request, response.clone());
  }
  return response;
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

// The shell, the manifest and the logo first, then the bundle; every entry resolved against the scope.
function precacheUrls(scope, manifest) {
  return ['./', 'site.webmanifest', 'logo.svg', ...manifest].map(
    (path) => new URL(path, scope).href,
  );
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
    event.respondWith(cacheFirst(request));
  } else if (isMlAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, ML_CACHE_NAME));
  } else if (isAppShellRequest(url.pathname, request.mode)) {
    event.respondWith(networkFirst(request));
  }
});
