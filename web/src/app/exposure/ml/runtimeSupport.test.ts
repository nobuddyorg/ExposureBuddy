import { describe, expect, it } from 'vitest';

import {
  canRunDetection,
  inferenceThreads,
  runtimeBuilds,
} from './runtimeSupport';

describe('canRunDetection', () => {
  it('is true where WebAssembly validates a SIMD module, as Node does', () => {
    expect(canRunDetection(globalThis)).toBe(true);
  });

  it('is false without WebAssembly', () => {
    expect(canRunDetection({})).toBe(false);
  });

  it('is false where WebAssembly has no SIMD', () => {
    expect(canRunDetection({ WebAssembly: { validate: () => false } })).toBe(
      false,
    );
  });

  it('asks about a module whose one function uses a SIMD instruction', () => {
    const asked: Uint8Array[] = [];
    canRunDetection({
      WebAssembly: {
        validate: (bytes) => {
          asked.push(bytes as Uint8Array);
          return true;
        },
      },
    });
    expect(asked).toHaveLength(1);
    // The magic number and version 1, then the SIMD prefix 0xfd that only a SIMD-capable engine accepts.
    expect(Array.from(asked[0].subarray(0, 8))).toEqual([
      0, 97, 115, 109, 1, 0, 0, 0,
    ]);
    expect(asked[0]).toContain(0xfd);
    expect(WebAssembly.validate(asked[0].filter((byte) => byte !== 0xfd))).toBe(
      false,
    );
  });
});

const CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const FIREFOX =
  'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15';
const CHROME_ON_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1';

/** An isolated page, or a worker of one, on a device with `hardwareConcurrency` cores. */
function isolatedScope(userAgent: string, hardwareConcurrency = 4) {
  return {
    crossOriginIsolated: true,
    navigator: { userAgent, hardwareConcurrency },
  };
}

describe('inferenceThreads', () => {
  it('leaves one core to the page on Wasm, up to four threads', () => {
    expect(inferenceThreads('wasm', isolatedScope(CHROME, 3))).toBe(2);
    expect(inferenceThreads('wasm', isolatedScope(CHROME, 4))).toBe(3);
    expect(inferenceThreads('wasm', isolatedScope(CHROME, 16))).toBe(4);
    expect(inferenceThreads('wasm', isolatedScope(FIREFOX, 4))).toBe(3);
  });

  it('is one on a device with one or two cores', () => {
    expect(inferenceThreads('wasm', isolatedScope(CHROME, 1))).toBe(1);
    expect(inferenceThreads('wasm', isolatedScope(CHROME, 2))).toBe(1);
  });

  it('is one where the GPU does the work', () => {
    expect(inferenceThreads('webgpu', isolatedScope(CHROME))).toBe(1);
  });

  // The first visit, a hard reload, a page an older build opened: no shared memory.
  it('is one on a page that is not isolated, or cannot say', () => {
    const { navigator } = isolatedScope(CHROME);
    expect(
      inferenceThreads('wasm', { navigator, crossOriginIsolated: false }),
    ).toBe(1);
    expect(inferenceThreads('wasm', { navigator })).toBe(1);
  });

  it('is one in every WebKit browser, whatever it calls itself', () => {
    expect(inferenceThreads('wasm', isolatedScope(SAFARI))).toBe(1);
    expect(inferenceThreads('wasm', isolatedScope(CHROME_ON_IPHONE))).toBe(1);
  });
});

describe('runtimeBuilds', () => {
  it('names the WebGPU build alone where there is a GPU: the plain one cannot use it', () => {
    expect(runtimeBuilds('webgpu')).toEqual([
      {
        loader: 'ort-wasm-simd-threaded.asyncify.mjs',
        binary: 'ort-wasm-simd-threaded.asyncify.wasm',
      },
    ]);
  });

  it('prefers the plain build on Wasm, and keeps the other for a device that holds only that one', () => {
    expect(runtimeBuilds('wasm')).toEqual([
      {
        loader: 'ort-wasm-simd-threaded.mjs',
        binary: 'ort-wasm-simd-threaded.wasm',
      },
      ...runtimeBuilds('webgpu'),
    ]);
  });
});
