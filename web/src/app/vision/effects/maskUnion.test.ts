import { describe, expect, it } from 'vitest';

import { maskUnion } from './maskUnion';

describe('maskUnion', () => {
  it('marks a pixel set in either mask, 128 and up', () => {
    const one = { width: 4, height: 1, data: Uint8Array.of(0, 128, 0, 127) };
    const two = { width: 4, height: 1, data: Uint8Array.of(0, 0, 128, 127) };
    expect(maskUnion(one, two)).toEqual({
      width: 4,
      height: 1,
      data: Uint8Array.of(0, 255, 255, 0),
    });
  });
});
