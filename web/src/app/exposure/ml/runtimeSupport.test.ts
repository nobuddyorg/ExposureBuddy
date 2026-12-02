import { describe, expect, it } from 'vitest';

import { canRunDetection } from './runtimeSupport';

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
