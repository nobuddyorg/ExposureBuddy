import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InferenceBackend } from '../../vision/pipeline/moverFinders';
import { openWithFallback } from './gpuFallback';

/** An opener whose sessions are the backends they were opened on. */
function fakeOpener() {
  return {
    open: vi.fn((backend: InferenceBackend) => Promise.resolve(backend)),
    release: vi.fn(() => Promise.resolve()),
  };
}

/** A pass that only Wasm finishes, as after a lost device. */
const lostDevice = new Error('device lost');
const passOnWasm = (session: InferenceBackend) =>
  session === 'webgpu'
    ? Promise.reject(lostDevice)
    : Promise.resolve(`pass on ${session}`);

describe('openWithFallback', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs on the backend it was asked for while that works', async () => {
    const opener = fakeOpener();
    const model = await openWithFallback('webgpu', opener);

    expect(await model.run((session) => Promise.resolve(session))).toBe(
      'webgpu',
    );
    expect(opener.open.mock.calls).toEqual([['webgpu']]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('opens on Wasm when the GPU refuses the model, and says why', async () => {
    const opener = fakeOpener();
    const refused = new Error('no device');
    opener.open.mockRejectedValueOnce(refused);

    const model = await openWithFallback('webgpu', opener);

    expect(await model.run(passOnWasm)).toBe('pass on wasm');
    expect(opener.open.mock.calls).toEqual([['webgpu'], ['wasm']]);
    expect(warn).toHaveBeenCalledWith(
      'The model failed on WebGPU and moves to Wasm:',
      refused,
    );
  });

  it('repeats a pass the GPU failed on Wasm, where the later ones stay', async () => {
    const opener = fakeOpener();
    const model = await openWithFallback('webgpu', opener);
    const job = vi.fn(passOnWasm);

    expect(await model.run(job)).toBe('pass on wasm');
    expect(await model.run(job)).toBe('pass on wasm');

    expect(job.mock.calls).toEqual([['webgpu'], ['wasm'], ['wasm']]);
    expect(opener.open.mock.calls).toEqual([['webgpu'], ['wasm']]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      lostDevice,
    );
  });

  // Two models at once are more than a phone short of memory can hold.
  it("frees the GPU's session before it opens the other, and the other at the end", async () => {
    const opener = fakeOpener();
    const model = await openWithFallback('webgpu', opener);
    await model.run(passOnWasm);
    expect(opener.release.mock.calls).toEqual([['webgpu']]);
    expect(opener.release.mock.invocationCallOrder[0]).toBeLessThan(
      opener.open.mock.invocationCallOrder[1],
    );

    await model.release();
    expect(opener.release.mock.calls).toEqual([['webgpu'], ['wasm']]);
  });

  it('moves on even when the lost session cannot be freed', async () => {
    const opener = fakeOpener();
    const stuck = new Error('no such session');
    opener.release.mockRejectedValueOnce(stuck);
    const model = await openWithFallback('webgpu', opener);

    expect(await model.run(passOnWasm)).toBe('pass on wasm');
    expect(warn).toHaveBeenCalledWith('Freeing a model failed:', stuck);
  });

  it("throws Wasm's own failure to open, once the GPU has failed", async () => {
    const opener = fakeOpener();
    const outOfMemory = new Error('out of memory');
    opener.open
      .mockRejectedValueOnce(new Error('no device'))
      .mockRejectedValueOnce(outOfMemory);

    await expect(openWithFallback('webgpu', opener)).rejects.toBe(outOfMemory);
  });

  it('repeats a pass only once: a second failure is thrown', async () => {
    const model = await openWithFallback('webgpu', fakeOpener());
    const job = vi
      .fn()
      .mockRejectedValueOnce(lostDevice)
      .mockRejectedValueOnce(new Error('bad input'));

    await expect(model.run(job)).rejects.toThrow('bad input');
    expect(job).toHaveBeenCalledTimes(2);
  });

  it('throws a later failure on Wasm at once, the GPU long given up', async () => {
    const opener = fakeOpener();
    const model = await openWithFallback('webgpu', opener);
    await model.run(passOnWasm);
    const broken = new Error('broken');
    const job = vi.fn(() => Promise.reject(broken));

    await expect(model.run(job)).rejects.toBe(broken);
    expect(job).toHaveBeenCalledTimes(1);
    expect(opener.open).toHaveBeenCalledTimes(2);
  });

  it('has nothing to fall back to from Wasm: neither opening nor a pass is repeated', async () => {
    const opener = fakeOpener();
    const broken = new Error('broken');
    const model = await openWithFallback('wasm', opener);
    const job = vi.fn(() => Promise.reject(broken));
    await expect(model.run(job)).rejects.toBe(broken);
    expect(job).toHaveBeenCalledTimes(1);
    expect(opener.release).not.toHaveBeenCalled();

    opener.open.mockClear().mockRejectedValueOnce(broken);
    await expect(openWithFallback('wasm', opener)).rejects.toBe(broken);
    expect(opener.open).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
