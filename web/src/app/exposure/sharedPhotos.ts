// Written by public/sw.js when the share target receives a POST; the cache name and the URL shape are its contract.
export const SHARED_PHOTOS_CACHE = 'exposurebuddy-shared-photos';

// The service worker answers a share with a redirect to `<scope>?shared=1`.
const SHARED_PARAM = 'shared';

const SHARED_PHOTO_PATH = /\/shared-photo\/(\d+)\/([^/]+)$/;

interface SharedEntry {
  readonly request: Request;
  readonly index: number;
  readonly name: string;
}

/** True when the page was opened by the share target's redirect. */
export function isSharedLaunch(search: string): boolean {
  return new URLSearchParams(search).get(SHARED_PARAM) === '1';
}

/** The same URL without the share marker, so a reload does not look for shared photos again. */
export function withoutSharedParam(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(SHARED_PARAM);
  return url.href;
}

function toSharedEntry(request: Request): SharedEntry[] {
  const match = SHARED_PHOTO_PATH.exec(new URL(request.url).pathname);
  if (!match) return [];
  return [
    { request, index: Number(match[1]), name: decodeURIComponent(match[2]) },
  ];
}

/** Deletes whatever a share left behind. */
export async function discardSharedPhotos(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await caches.delete(SHARED_PHOTOS_CACHE);
}

async function readSharedPhotos(cache: Cache): Promise<File[]> {
  const entries = (await cache.keys())
    .flatMap(toSharedEntry)
    .sort((first, second) => first.index - second.index);

  const files: File[] = [];
  for (const { request, name } of entries) {
    const response = await cache.match(request);
    if (!response) continue;
    const type = response.headers.get('content-type') ?? '';
    files.push(new File([await response.blob()], name, { type }));
  }
  return files;
}

/** The files shared to the app since the last call, in the order shared; the cache is emptied either way, a failed read included. */
export async function takeSharedPhotos(): Promise<File[]> {
  if (typeof caches === 'undefined') return [];
  try {
    return await readSharedPhotos(await caches.open(SHARED_PHOTOS_CACHE));
  } finally {
    await discardSharedPhotos();
  }
}
