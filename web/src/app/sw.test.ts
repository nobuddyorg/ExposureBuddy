import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  extractConstant,
  extractFunction,
  load,
  source,
} from './sw.test-support';

describe('isHashedStaticAsset', () => {
  const isHashedStaticAsset = load<(pathname: string) => boolean>(
    'isHashedStaticAsset',
  );

  it('matches a content-hashed Next.js chunk, the worker bundles included', () => {
    expect(isHashedStaticAsset('/ExposureBuddy/_next/static/chunks/1.js')).toBe(
      true,
    );
    expect(
      isHashedStaticAsset(
        '/ExposureBuddy/_next/static/chunks/exposure.worker.js',
      ),
    ).toBe(true);
  });

  it('does not match the app shell or the manifest', () => {
    expect(isHashedStaticAsset('/ExposureBuddy/')).toBe(false);
    expect(isHashedStaticAsset('/ExposureBuddy/site.webmanifest')).toBe(false);
  });
});

describe('isMlAsset', () => {
  const isMlAsset = load<(pathname: string) => boolean>('isMlAsset');

  it('matches the model and the Wasm runtime under ml/', () => {
    expect(isMlAsset('/ExposureBuddy/ml/rfdetr-seg-small.q8.onnx')).toBe(true);
    expect(
      isMlAsset('/ExposureBuddy/ml/ort-wasm-simd-threaded.asyncify.wasm'),
    ).toBe(true);
  });

  it('does not match the shell, a hashed chunk or a name that only contains ml', () => {
    expect(isMlAsset('/ExposureBuddy/')).toBe(false);
    expect(isMlAsset('/ExposureBuddy/_next/static/chunks/html.js')).toBe(false);
    expect(isMlAsset('/ExposureBuddy/xml/a.xml')).toBe(false);
  });
});

describe('isAppShellRequest', () => {
  const isAppShellRequest =
    load<(pathname: string, mode: string) => boolean>('isAppShellRequest');

  it('matches a navigation regardless of which page it lands on', () => {
    expect(isAppShellRequest('/ExposureBuddy/', 'navigate')).toBe(true);
    expect(isAppShellRequest('/ExposureBuddy/missing/', 'navigate')).toBe(true);
  });

  it('matches the manifest and the header logo even outside a navigation', () => {
    expect(isAppShellRequest('/ExposureBuddy/site.webmanifest', 'cors')).toBe(
      true,
    );
    expect(isAppShellRequest('/ExposureBuddy/logo.svg', 'no-cors')).toBe(true);
  });

  it('matches neither a hashed asset nor an installer icon', () => {
    expect(
      isAppShellRequest('/ExposureBuddy/_next/static/chunks/1.js', 'cors'),
    ).toBe(false);
    expect(isAppShellRequest('/ExposureBuddy/icon-512.png', 'no-cors')).toBe(
      false,
    );
  });
});

describe('the fetch handler', () => {
  it('never intercepts a non-GET request', () => {
    expect(source).toContain("request.method !== 'GET'");
  });

  // The one POST it answers, before the GET-only strategies: the browser's page cannot read a POST body.
  it('hands a share to receiveShare before anything else', () => {
    const handler = source.slice(source.indexOf("addEventListener('fetch'"));
    expect(handler).toContain(
      'if (isShareTargetRequest(request.url, request.method, scope)) {\n    event.respondWith(receiveShare(request, scope));\n    return;\n  }',
    );
    expect(handler.indexOf('isShareTargetRequest')).toBeLessThan(
      handler.indexOf("request.method !== 'GET'"),
    );
  });

  // Nothing cross-origin is ever cached, so nothing the app did not ship can end up in Cache Storage.
  it('never intercepts a cross-origin request', () => {
    expect(source).toContain('url.origin !== self.location.origin');
  });
});

describe('cacheNameFor', () => {
  const cacheNameFor = load<(search: string) => string>(
    'cacheNameFor',
    "const CACHE_PREFIX = 'exposurebuddy-';",
  );

  it('names the cache after the build that registered the worker', () => {
    expect(cacheNameFor('?build=abc-123')).toBe('exposurebuddy-abc-123');
  });

  // An old build's HTML registers plain sw.js; its worker still needs a cache the next build can delete.
  it('falls back to one prefixed name when no build is given', () => {
    expect(cacheNameFor('')).toBe('exposurebuddy-unversioned');
  });
});

describe('isStaleCache', () => {
  const isStaleCache = load<(key: string, current: string) => boolean>(
    'isStaleCache',
    extractConstant('CACHE_PREFIX') +
      extractConstant('ML_CACHE_NAME') +
      extractConstant('SHARED_PHOTOS_CACHE'),
  );

  it("marks an earlier build's cache, and the pre-versioning one, for deletion", () => {
    expect(isStaleCache('exposurebuddy-old', 'exposurebuddy-new')).toBe(true);
    expect(isStaleCache('exposurebuddy-unversioned', 'exposurebuddy-new')).toBe(
      true,
    );
  });

  it("keeps the current build's cache", () => {
    expect(isStaleCache('exposurebuddy-new', 'exposurebuddy-new')).toBe(false);
  });

  it('keeps the model cache across builds', () => {
    expect(isStaleCache('exposurebuddy-ml-3', 'exposurebuddy-new')).toBe(false);
  });

  // A new build may activate between the share and the page taking it.
  it('keeps the photos a share left for the page', () => {
    expect(
      isStaleCache('exposurebuddy-shared-photos', 'exposurebuddy-new'),
    ).toBe(false);
  });

  it('deletes the caches of earlier models and runtimes', () => {
    expect(isStaleCache('exposurebuddy-ml-1', 'exposurebuddy-new')).toBe(true);
    expect(isStaleCache('exposurebuddy-ml-2', 'exposurebuddy-new')).toBe(true);
  });

  // Every project page of a GitHub account shares one origin, and with it Cache Storage.
  it("never touches another site's cache on the same origin", () => {
    expect(isStaleCache('collectionbuddy-v1', 'exposurebuddy-new')).toBe(false);
  });
});

describe('cacheFirst', () => {
  const cacheFirst = load<
    (
      request: Request,
      cacheName?: string,
    ) => Promise<{ response: Response; stored: Promise<void> }>
  >('cacheFirst', "const CACHE_NAME = 'exposurebuddy-test';");
  const request = new Request(
    'https://example.test/ExposureBuddy/_next/static/chunks/1.js',
  );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers from the cache without touching the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('caches', {
      match: vi.fn().mockResolvedValue(new Response('cached chunk')),
    });

    const { response } = await cacheFirst(request);

    expect(await response.text()).toBe('cached chunk');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches a miss and stores a good response for next time', async () => {
    const cache = { put: vi.fn().mockResolvedValue(undefined) };
    vi.stubGlobal('caches', {
      match: vi.fn().mockResolvedValue(undefined),
      open: vi.fn().mockResolvedValue(cache),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('fresh chunk', { status: 200 })),
    );

    const { response, stored } = await cacheFirst(request);
    await stored;

    expect(await response.text()).toBe('fresh chunk');
    expect(cache.put).toHaveBeenCalledWith(request, expect.any(Response));
  });

  // A full disk, say: the page still gets its file, and nothing is left unhandled.
  it('answers all the same when the copy cannot be stored, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quota = new DOMException('Quota exceeded', 'QuotaExceededError');
    vi.stubGlobal('caches', {
      match: vi.fn().mockResolvedValue(undefined),
      open: vi
        .fn()
        .mockResolvedValue({ put: vi.fn().mockRejectedValue(quota) }),
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('fresh')));

    const { response, stored } = await cacheFirst(request);

    await expect(stored).resolves.toBeUndefined();
    expect(await response.text()).toBe('fresh');
    expect(warn).toHaveBeenCalledWith(`Caching ${request.url} failed:`, quota);
    warn.mockRestore();
  });

  it('passes an error status through without caching it', async () => {
    const open = vi.fn();
    vi.stubGlobal('caches', {
      match: vi.fn().mockResolvedValue(undefined),
      open,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('missing', { status: 404 })),
    );

    const { response } = await cacheFirst(request);

    expect(response.status).toBe(404);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('networkFirst', () => {
  const networkFirst = load<(request: Request) => Promise<Response>>(
    'networkFirst',
    "const CACHE_NAME = 'exposurebuddy-test';",
  );
  const request = new Request('https://example.test/ExposureBuddy/');

  function stubCache(cached?: Response) {
    const cache = {
      match: vi.fn().mockResolvedValue(cached),
      put: vi.fn().mockResolvedValue(undefined),
    };
    const open = vi.fn().mockResolvedValue(cache);
    vi.stubGlobal('caches', { open });
    return { cache, open };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // A cached shell from an earlier build would load chunks the deploy removed.
  it("answers with the network's page even when one is cached, and caches it", async () => {
    const { cache, open } = stubCache(new Response('old build'));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('new build', { status: 200 })),
    );

    const response = await networkFirst(request);

    expect(await response.text()).toBe('new build');
    expect(open).toHaveBeenCalledWith('exposurebuddy-test');
    expect(cache.put).toHaveBeenCalledWith(request, expect.any(Response));
    expect(cache.match).not.toHaveBeenCalled();
  });

  it('passes an error status through without caching it', async () => {
    const { cache } = stubCache(new Response('old build'));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('missing', { status: 404 })),
    );

    const response = await networkFirst(request);

    expect(response.status).toBe(404);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('falls back to the cached page when the network is gone', async () => {
    stubCache(new Response('offline copy'));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));

    const response = await networkFirst(request);

    expect(await response.text()).toBe('offline copy');
  });

  // A share's redirect lands on `?shared=1`, which no cached page was stored under.
  it('falls back to the cached page whatever the query', async () => {
    const { cache } = stubCache(new Response('offline copy'));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const shared = new Request('https://example.test/ExposureBuddy/?shared=1');

    await networkFirst(shared);

    expect(cache.match).toHaveBeenCalledWith(shared, { ignoreSearch: true });
  });

  it('fails as the network did when offline with nothing cached', async () => {
    stubCache();
    const failure = new TypeError('offline');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));

    await expect(networkFirst(request)).rejects.toBe(failure);
  });
});

describe('manifestUrl', () => {
  const manifestUrl = load<(scope: string, search: string) => string>(
    'manifestUrl',
    "const PRECACHE_MANIFEST = 'precache.json';",
  );

  it("names the manifest beside the worker, under the site's base path, with the build as cache buster", () => {
    expect(
      manifestUrl('https://x.github.io/ExposureBuddy/', '?build=abc-123'),
    ).toBe('https://x.github.io/ExposureBuddy/precache.json?build=abc-123');
  });

  it('asks for the plain manifest when the registration carried no build', () => {
    expect(manifestUrl('https://x.github.io/ExposureBuddy/', '')).toBe(
      'https://x.github.io/ExposureBuddy/precache.json',
    );
  });
});

describe('precacheUrls', () => {
  const precacheUrls =
    load<(scope: string, manifest: readonly string[]) => string[]>(
      'precacheUrls',
    );
  const scope = 'https://x.github.io/ExposureBuddy/';

  it('starts with both pages, the web manifest and the logo, resolved against the scope', () => {
    expect(precacheUrls(scope, [])).toEqual([
      'https://x.github.io/ExposureBuddy/',
      'https://x.github.io/ExposureBuddy/privacy/',
      'https://x.github.io/ExposureBuddy/site.webmanifest',
      'https://x.github.io/ExposureBuddy/logo.svg',
    ]);
  });

  // The manifest lists paths relative to the export root, which is the scope, whatever the base path is.
  it('resolves every manifest entry relative to the scope', () => {
    expect(
      precacheUrls(scope, [
        '_next/static/chunks/abc.js',
        '_next/static/chunks/turbopack-worker-def.js',
      ]),
    ).toEqual([
      'https://x.github.io/ExposureBuddy/',
      'https://x.github.io/ExposureBuddy/privacy/',
      'https://x.github.io/ExposureBuddy/site.webmanifest',
      'https://x.github.io/ExposureBuddy/logo.svg',
      'https://x.github.io/ExposureBuddy/_next/static/chunks/abc.js',
      'https://x.github.io/ExposureBuddy/_next/static/chunks/turbopack-worker-def.js',
    ]);
  });

  it('works at the origin root, as on a custom domain', () => {
    expect(
      precacheUrls('https://exposurebuddy.example/', ['_next/static/a.css']),
    ).toEqual([
      'https://exposurebuddy.example/',
      'https://exposurebuddy.example/privacy/',
      'https://exposurebuddy.example/site.webmanifest',
      'https://exposurebuddy.example/logo.svg',
      'https://exposurebuddy.example/_next/static/a.css',
    ]);
  });
});

describe('fetchManifest', () => {
  const fetchManifest =
    load<(url: string) => Promise<string[]>>('fetchManifest');
  const url = 'https://example.test/ExposureBuddy/precache.json?build=x';

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the list the server sent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json(['_next/static/chunks/a.js'])),
    );

    await expect(fetchManifest(url)).resolves.toEqual([
      '_next/static/chunks/a.js',
    ]);
  });

  // `next dev` answers with its 404 page; caching that as a manifest must fail loudly, not quietly.
  it('fails with the status when the manifest is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('nope', { status: 404 })),
    );

    await expect(fetchManifest(url)).rejects.toThrow('404');
  });

  it('fails when the body is not a list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ files: [] })),
    );

    await expect(fetchManifest(url)).rejects.toThrow('not a list');
  });
});

describe('precache', () => {
  const scope = 'https://example.test/ExposureBuddy/';
  const precache = load<() => Promise<void>>(
    'precache',
    [
      "const CACHE_NAME = 'exposurebuddy-test';",
      "const PRECACHE_MANIFEST = 'precache.json';",
      extractFunction('manifestUrl'),
      extractFunction('precacheUrls'),
      extractFunction('fetchManifest'),
    ].join('\n'),
  );

  function stubWorkerScope() {
    const cache = { addAll: vi.fn().mockResolvedValue(undefined) };
    vi.stubGlobal('self', {
      registration: { scope },
      location: { search: '?build=abc' },
    });
    vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue(cache) });
    return cache;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches this build's manifest and adds the shell and every entry to this build's cache", async () => {
    const cache = stubWorkerScope();
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(Response.json(['_next/static/chunks/a.js']));
    vi.stubGlobal('fetch', fetchSpy);

    await precache();

    expect(fetchSpy).toHaveBeenCalledWith(`${scope}precache.json?build=abc`);
    expect(cache.addAll).toHaveBeenCalledWith([
      scope,
      `${scope}privacy/`,
      `${scope}site.webmanifest`,
      `${scope}logo.svg`,
      `${scope}_next/static/chunks/a.js`,
    ]);
  });

  it('fails as the manifest fetch did, so the install handler can report it', async () => {
    const cache = stubWorkerScope();
    const failure = new TypeError('offline');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));

    await expect(precache()).rejects.toBe(failure);
    expect(cache.addAll).not.toHaveBeenCalled();
  });
});

describe('the install handler', () => {
  it('holds the install until the precache settles, and never fails it', () => {
    expect(source).toContain('event.waitUntil(\n    precache().catch(');
    expect(source).toContain('console.warn(');
  });

  it('activates without waiting for the old worker to lose its tabs', () => {
    expect(source).toContain('self.skipWaiting();');
  });
});

describe('cache versioning', () => {
  it("activating a worker deletes the earlier builds' caches", () => {
    expect(source).toContain(
      'const CACHE_NAME = cacheNameFor(self.location.search);',
    );
    expect(source).toContain('.filter((key) => isStaleCache(key, CACHE_NAME))');
  });

  it('serves the app shell network-first and hashed assets cache-first, isolated', () => {
    expect(source).toContain(
      'event.respondWith(networkFirst(request).then(isolated));',
    );
    expect(source).toContain(
      'cacheFirst(request).then(({ response }) => isolated(response)),',
    );
  });

  it('serves the model and its runtime in turns, isolated', () => {
    expect(source).toContain(
      'event.respondWith(mlAsset(request).then(isolated));',
    );
  });
});
