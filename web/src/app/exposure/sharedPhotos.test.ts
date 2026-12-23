import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  discardSharedPhotos,
  isSharedLaunch,
  SHARED_PHOTOS_CACHE,
  takeSharedPhotos,
  withoutSharedParam,
} from './sharedPhotos';

const BASE = 'https://example.test/ExposureBuddy';

type Stored = [url: string, body: string, type?: string];

// A Cache Storage holding one cache, enough for what takeSharedPhotos touches.
function fakeCacheStorage(stored: Stored[], missing: string[] = []) {
  // A Blob body, not a string: a string body would add its own text/plain type.
  const entries = new Map(
    stored.map(([url, body, type]) => [
      url,
      new Response(new Blob([body], type ? { type } : {})),
    ]),
  );
  const cache = {
    keys: vi.fn(async () => [...entries.keys()].map((url) => new Request(url))),
    match: vi.fn(async (request: Request) =>
      missing.includes(request.url) ? undefined : entries.get(request.url),
    ),
  };
  const storage = {
    open: vi.fn(async () => cache),
    delete: vi.fn(async () => true),
  };
  vi.stubGlobal('caches', storage);
  return storage;
}

describe('isSharedLaunch', () => {
  it("is true for the share target's redirect", () => {
    expect(isSharedLaunch('?shared=1')).toBe(true);
    expect(isSharedLaunch('?lang=de&shared=1')).toBe(true);
  });

  it('is false for a plain visit or another value', () => {
    expect(isSharedLaunch('')).toBe(false);
    expect(isSharedLaunch('?shared=0')).toBe(false);
    expect(isSharedLaunch('?shared')).toBe(false);
  });
});

describe('withoutSharedParam', () => {
  it('drops the marker and keeps the rest of the URL', () => {
    expect(withoutSharedParam(`${BASE}/?shared=1`)).toBe(`${BASE}/`);
    expect(withoutSharedParam(`${BASE}/?a=b&shared=1#top`)).toBe(
      `${BASE}/?a=b#top`,
    );
  });
});

describe('discardSharedPhotos', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('deletes the cache the service worker writes to, without reading it', async () => {
    const storage = fakeCacheStorage([[`${BASE}/shared-photo/0/a.jpg`, '']]);

    await discardSharedPhotos();

    expect(storage.delete).toHaveBeenCalledWith('exposurebuddy-shared-photos');
    expect(storage.open).not.toHaveBeenCalled();
  });

  it('has nothing to do where the browser has no Cache Storage', async () => {
    vi.stubGlobal('caches', undefined);

    await expect(discardSharedPhotos()).resolves.toBeUndefined();
  });
});

describe('takeSharedPhotos', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives nothing back where the browser has no Cache Storage', async () => {
    vi.stubGlobal('caches', undefined);

    expect(await takeSharedPhotos()).toEqual([]);
  });

  it('reads every shared photo in the order it was shared, with its name and type', async () => {
    fakeCacheStorage([
      [`${BASE}/shared-photo/1/second.png`, 'png-bytes', 'image/png'],
      [`${BASE}/shared-photo/0/IMG%200001%231.jpg`, 'jpeg-bytes', 'image/jpeg'],
    ]);

    const files = await takeSharedPhotos();

    expect(files.map((file) => [file.name, file.type])).toEqual([
      ['IMG 0001#1.jpg', 'image/jpeg'],
      ['second.png', 'image/png'],
    ]);
    expect(await files[0].text()).toBe('jpeg-bytes');
    expect(await files[1].text()).toBe('png-bytes');
  });

  // A burst runs to dozens of photos: "10" sorts before "9" as text.
  it('orders by the number, not the text, past nine photos', async () => {
    fakeCacheStorage([
      [`${BASE}/shared-photo/10/eleventh.jpg`, ''],
      [`${BASE}/shared-photo/9/tenth.jpg`, ''],
    ]);

    const files = await takeSharedPhotos();

    expect(files.map((file) => file.name)).toEqual([
      'tenth.jpg',
      'eleventh.jpg',
    ]);
  });

  // Android sometimes hands over a photo with no type; the picker then goes by the name.
  it('leaves the type empty when none was stored', async () => {
    fakeCacheStorage([[`${BASE}/shared-photo/0/a.heic`, '']]);

    const [file] = await takeSharedPhotos();

    expect(file.type).toBe('');
  });

  it('opens and then empties the cache the service worker writes to', async () => {
    const storage = fakeCacheStorage([[`${BASE}/shared-photo/0/a.jpg`, '']]);

    await takeSharedPhotos();

    expect(storage.open).toHaveBeenCalledWith(SHARED_PHOTOS_CACHE);
    expect(storage.delete).toHaveBeenCalledWith(SHARED_PHOTOS_CACHE);
    expect(SHARED_PHOTOS_CACHE).toBe('exposurebuddy-shared-photos');
  });

  it('skips an entry outside the shared-photo shape and one gone before it was read', async () => {
    fakeCacheStorage(
      [
        [`${BASE}/elsewhere/0/a.jpg`, ''],
        [`${BASE}/shared-photo/x/b.jpg`, ''],
        [`${BASE}/shared-photo/2/c.jpg/more`, ''],
        [`${BASE}/shared-photo/0/gone.jpg`, ''],
        [`${BASE}/shared-photo/1/kept.jpg`, ''],
      ],
      [`${BASE}/shared-photo/0/gone.jpg`],
    );

    const files = await takeSharedPhotos();

    expect(files.map((file) => file.name)).toEqual(['kept.jpg']);
  });

  it('empties the cache even when a photo in it cannot be read', async () => {
    const storage = fakeCacheStorage([[`${BASE}/shared-photo/0/a.jpg`, '']]);
    const failure = new Error('disk error');
    const cache = await storage.open();
    cache.match.mockRejectedValue(failure);

    await expect(takeSharedPhotos()).rejects.toBe(failure);
    expect(storage.delete).toHaveBeenCalledWith(SHARED_PHOTOS_CACHE);
  });

  it('gives nothing back, and still empties the cache, when nothing was shared', async () => {
    const storage = fakeCacheStorage([]);

    expect(await takeSharedPhotos()).toEqual([]);
    expect(storage.delete).toHaveBeenCalledWith(SHARED_PHOTOS_CACHE);
  });
});
