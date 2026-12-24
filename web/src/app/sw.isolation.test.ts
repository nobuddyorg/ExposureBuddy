import { describe, expect, it } from 'vitest';

import { load } from './sw.test-support';

const isolated = load<(response: Response) => Response>('isolated');

describe('isolated', () => {
  it('adds the two headers that isolate a page, and keeps the rest of the answer', async () => {
    const response = isolated(
      new Response('<!doctype html>', {
        status: 203,
        statusText: 'Kept',
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe(
      'same-origin',
    );
    expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe(
      'require-corp',
    );
    expect(response.headers.get('Content-Type')).toBe('text/html');
    expect(response.status).toBe(203);
    expect(response.statusText).toBe('Kept');
    expect(await response.text()).toBe('<!doctype html>');
  });

  // A stored response's URL is the cache key, without the `#params=` a Turbopack worker chunk boots from;
  // a browser gives a fresh Response the request's URL instead, fragment included.
  it('answers with a copy, never the response it was given', () => {
    const stored = new Response('cached chunk');
    expect(isolated(stored)).not.toBe(stored);
  });

  it('copies an answer without a body, as an error page may be', () => {
    expect(isolated(new Response(null, { status: 404 })).status).toBe(404);
  });

  // An opaque redirect (`/privacy` to `/privacy/`) and a network error cannot be rebuilt: the browser must get them as they are.
  it('returns a response of status 0 untouched', () => {
    const failed = Response.error();
    expect(isolated(failed)).toBe(failed);
  });
});
