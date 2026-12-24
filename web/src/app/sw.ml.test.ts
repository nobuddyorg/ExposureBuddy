import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import packageJson from '../../package.json';
import { extractConstant, extractFunction, load } from './sw.test-support';

/** Cache Storage with one empty cache whose copies arrive as they are put; `put` can be told to fail. */
function stubCache() {
  const entries = new Map<string, Response>();
  const put = vi.fn(async (request: Request, response: Response) => {
    entries.set(request.url, response);
  });
  vi.stubGlobal('caches', {
    match: async (request: Request) => entries.get(request.url)?.clone(),
    open: async () => ({ put }),
  });
  return put;
}

describe('mlAsset', () => {
  // Its own evaluation per test: the turns are state of the worker.
  const loadMlAsset = () =>
    load<(request: Request) => Promise<Response>>(
      'mlAsset',
      [
        "const CACHE_NAME = 'exposurebuddy-test';",
        "const ML_CACHE_NAME = 'exposurebuddy-ml-test';",
        extractConstant('mlTurns'),
        extractConstant('ML_TURN_LIMIT_MS'),
        extractFunction('cacheFirst'),
      ].join('\n'),
    );
  const modelRequest = () =>
    new Request('https://example.test/ExposureBuddy/ml/model.onnx');

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Two workers search a burst at once, and each opens the 54 MB model.
  it('downloads a file once for two requests at the same time', async () => {
    stubCache();
    const fetchSpy = vi.fn(async () => new Response('model'));
    vi.stubGlobal('fetch', fetchSpy);
    const mlAsset = loadMlAsset();

    const answers = await Promise.all([
      mlAsset(modelRequest()),
      mlAsset(modelRequest()),
    ]);

    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual([
      'model',
      'model',
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('lets the second try for itself when the first download failed', async () => {
    stubCache();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce(new Response('model')),
    );
    const mlAsset = loadMlAsset();

    const first = mlAsset(modelRequest());
    const second = mlAsset(modelRequest());

    await expect(first).rejects.toThrow('offline');
    expect(await (await second).text()).toBe('model');
  });

  it('lets the second download too when the copy of the first could not be stored', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubCache().mockRejectedValueOnce(new DOMException('Quota exceeded'));
    const fetchSpy = vi.fn(async () => new Response('model'));
    vi.stubGlobal('fetch', fetchSpy);
    const mlAsset = loadMlAsset();

    await Promise.all([mlAsset(modelRequest()), mlAsset(modelRequest())]);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  // A stalled or cancelled download must not hold the next try for the five minutes a browser gives a request.
  it('lets the second try for itself when the first download takes too long', async () => {
    vi.useFakeTimers();
    stubCache();
    const fetchSpy = vi
      .fn()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(new Response('model'));
    vi.stubGlobal('fetch', fetchSpy);
    const mlAsset = loadMlAsset();

    void mlAsset(modelRequest());
    const second = mlAsset(modelRequest());
    await vi.advanceTimersByTimeAsync(19_999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(await (await second).text()).toBe('model');
  });

  it('never makes one file wait for another', async () => {
    stubCache();
    const binary = 'https://example.test/ExposureBuddy/ml/runtime.wasm';
    vi.stubGlobal('fetch', (request: Request) =>
      request.url === binary
        ? Promise.resolve(new Response('runtime'))
        : new Promise(() => {}),
    );
    const mlAsset = loadMlAsset();

    void mlAsset(modelRequest());

    expect(await (await mlAsset(new Request(binary))).text()).toBe('runtime');
  });
});

// Installed copies keep ml/ across builds under names without a version, while ORT's JavaScript half ships with every build.
it('bump ML_CACHE_NAME in public/sw.js when the runtime version or the content of a listed file changed, then record it here (a new file is only recorded)', () => {
  const sha256 = (file: string) =>
    createHash('sha256')
      .update(readFileSync(`public/ml/${file}`))
      .digest('hex');

  expect({
    cache: /ml-\d+/.exec(extractConstant('ML_CACHE_NAME'))?.[0],
    runtime: packageJson.dependencies['onnxruntime-web'],
    people: sha256('rfdetr-seg-small.q8.onnx'),
    inpainting: sha256('lama-inpaint.q8.onnx'),
    features: sha256('xfeat-core.bin'),
  }).toEqual({
    cache: 'ml-3',
    runtime: '1.31.1',
    people: '1e4c9a4fd69010ded17ad899eeb82e91ab77fd42935ecaf47d4aff681f82912c',
    inpainting:
      'f5e5627346a1d800ef93700092d3c92b7d1b15ae2dba1cf84222b827f757a399',
    features:
      '1f724bd66b9881e7f6f519bbeb1cb53154c5cb1fe45aca4c6393fcf2daa9b636',
  });
});
