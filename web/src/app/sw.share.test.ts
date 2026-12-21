import { afterEach, describe, expect, it, vi } from 'vitest';

import { extractConstant, extractFunction, load } from './sw.test-support';

const SCOPE = 'https://x.github.io/ExposureBuddy/';

const SHARE_CONSTANTS = [
  'CACHE_PREFIX',
  'SHARED_PHOTOS_CACHE',
  'SHARE_TARGET_PATH',
  'SHARE_FILES_FIELD',
]
  .map(extractConstant)
  .join('');

/** Cache Storage with one cache, keyed by URL, enough for what the share functions touch. */
function fakeCacheStorage({ failPut = false } = {}) {
  const entries = new Map<string, Response>();
  const cache = {
    put: vi.fn(async (url: string, response: Response) => {
      if (failPut) throw new DOMException('Quota exceeded', 'QuotaExceeded');
      entries.set(url, response);
    }),
  };
  const storage = {
    open: vi.fn(async () => cache),
    delete: vi.fn(async () => {
      entries.clear();
      return true;
    }),
  };
  vi.stubGlobal('caches', storage);
  return { entries, storage };
}

function photo(name: string, type = 'image/jpeg') {
  return new File(['pixels'], name, { type });
}

describe('isShareTargetRequest', () => {
  const isShareTargetRequest = load<
    (url: string, method: string, scope: string) => boolean
  >('isShareTargetRequest', extractConstant('SHARE_TARGET_PATH'));

  it("matches a POST to the manifest's action under the scope", () => {
    expect(isShareTargetRequest(`${SCOPE}share-target/`, 'POST', SCOPE)).toBe(
      true,
    );
  });

  it('matches at the origin root, as on a custom domain', () => {
    expect(
      isShareTargetRequest(
        'https://exposurebuddy.example/share-target/',
        'POST',
        'https://exposurebuddy.example/',
      ),
    ).toBe(true);
  });

  // A GET of the path is a navigation the host answers with its 404, like any other unknown page.
  it('matches neither a GET of the action nor a POST anywhere else', () => {
    expect(isShareTargetRequest(`${SCOPE}share-target/`, 'GET', SCOPE)).toBe(
      false,
    );
    expect(isShareTargetRequest(SCOPE, 'POST', SCOPE)).toBe(false);
    expect(
      isShareTargetRequest(
        'https://x.github.io/OtherBuddy/share-target/',
        'POST',
        SCOPE,
      ),
    ).toBe(false);
  });
});

describe('sharedPhotoUrl', () => {
  const sharedPhotoUrl =
    load<(scope: string, index: number, name: string) => string>(
      'sharedPhotoUrl',
    );

  it('puts the position and the encoded name under the scope', () => {
    expect(sharedPhotoUrl(SCOPE, 3, 'IMG 0001#2.jpg')).toBe(
      `${SCOPE}shared-photo/3/IMG%200001%232.jpg`,
    );
  });

  it('keeps a slash in a name inside its one path segment', () => {
    expect(sharedPhotoUrl(SCOPE, 0, '../a/b.jpg')).toBe(
      `${SCOPE}shared-photo/0/..%2Fa%2Fb.jpg`,
    );
  });

  // `.` and `..` would resolve away as path segments and land outside shared-photo/.
  it('names a file called only dots after its position', () => {
    expect(sharedPhotoUrl(SCOPE, 1, '..')).toBe(
      `${SCOPE}shared-photo/1/shared-1`,
    );
    expect(sharedPhotoUrl(SCOPE, 2, '')).toBe(
      `${SCOPE}shared-photo/2/shared-2`,
    );
  });
});

describe('receiveShare', () => {
  const receiveShare = load<
    (request: Request, scope: string) => Promise<Response>
  >(
    'receiveShare',
    [
      SHARE_CONSTANTS,
      extractFunction('sharedPhotoUrl'),
      extractFunction('storeSharedPhotos'),
      extractFunction('sharedFilesOf'),
    ].join('\n'),
  );

  function share(form: FormData) {
    return new Request(`${SCOPE}share-target/`, {
      method: 'POST',
      body: form,
    });
  }

  function formWith(files: File[], extra: Record<string, string> = {}) {
    const form = new FormData();
    for (const file of files) form.append('photos', file);
    for (const [name, value] of Object.entries(extra)) form.append(name, value);
    return form;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps every shared file, in order, with its type, and redirects to the page with the marker', async () => {
    const { entries } = fakeCacheStorage();

    const response = await receiveShare(
      share(formWith([photo('a.jpg'), photo('b.png', 'image/png')])),
      SCOPE,
    );

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${SCOPE}?shared=1`);
    expect([...entries.keys()]).toEqual([
      `${SCOPE}shared-photo/0/a.jpg`,
      `${SCOPE}shared-photo/1/b.png`,
    ]);
    const second = entries.get(`${SCOPE}shared-photo/1/b.png`)!;
    expect(second.headers.get('content-type')).toBe('image/png');
    expect(await second.text()).toBe('pixels');
  });

  // Android sends a title or text along with some shares; only files are photos.
  it('ignores text fields and files under another name', async () => {
    const { entries } = fakeCacheStorage();
    const form = formWith([photo('a.jpg')], { photos: 'not a file' });
    form.append('other', photo('b.jpg'));

    await receiveShare(share(form), SCOPE);

    expect([...entries.keys()]).toEqual([`${SCOPE}shared-photo/0/a.jpg`]);
  });

  it('ignores the empty part a file field with nothing chosen sends', async () => {
    const { entries } = fakeCacheStorage();
    const form = formWith([new File([], ''), photo('a.jpg')]);

    await receiveShare(share(form), SCOPE);

    expect([...entries.keys()]).toEqual([`${SCOPE}shared-photo/0/a.jpg`]);
  });

  it('replaces a share the page never took', async () => {
    const { entries, storage } = fakeCacheStorage();
    entries.set(`${SCOPE}shared-photo/0/old.jpg`, new Response('old'));

    await receiveShare(share(formWith([photo('new.jpg')])), SCOPE);

    expect(storage.delete).toHaveBeenCalledWith('exposurebuddy-shared-photos');
    expect([...entries.keys()]).toEqual([`${SCOPE}shared-photo/0/new.jpg`]);
  });

  it('stores nothing, and still opens the page, when no file came', async () => {
    const { entries, storage } = fakeCacheStorage();

    const response = await receiveShare(share(formWith([])), SCOPE);

    expect(response.headers.get('location')).toBe(`${SCOPE}?shared=1`);
    expect(storage.open).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
  });

  it('stores nothing when the body is no form', async () => {
    const { entries } = fakeCacheStorage();
    const request = new Request(`${SCOPE}share-target/`, {
      method: 'POST',
      body: 'garbage',
    });

    const response = await receiveShare(request, SCOPE);

    expect(response.status).toBe(303);
    expect(entries.size).toBe(0);
  });

  // A burst that does not fit is not half a burst: the page says nothing arrived.
  it('keeps nothing when storing fails, and says why in the console', async () => {
    const { storage } = fakeCacheStorage({ failPut: true });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const response = await receiveShare(
      share(formWith([photo('a.jpg'), photo('b.jpg')])),
      SCOPE,
    );

    expect(response.status).toBe(303);
    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(consoleError).toHaveBeenCalledWith(
      'Storing the shared photos failed:',
      expect.any(DOMException),
    );
  });
});
