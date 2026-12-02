import { describe, expect, it } from 'vitest';

import { isOnInstance, type InstanceMask } from './instanceMask';

describe('isOnInstance', () => {
  // Two rows of three at (2, 1); the middle of the top row is off it.
  const instance: InstanceMask = {
    score: 0.9,
    bounds: { x: 2, y: 1, width: 3, height: 2 },
    data: Uint8Array.of(255, 0, 255, 255, 255, 255),
  };

  it('is true on the instance’s own pixels and false on a pixel of its bounds off it', () => {
    expect(isOnInstance(instance, { x: 2, y: 1 })).toBe(true);
    expect(isOnInstance(instance, { x: 4, y: 1 })).toBe(true);
    expect(isOnInstance(instance, { x: 3, y: 2 })).toBe(true);
    expect(isOnInstance(instance, { x: 3, y: 1 })).toBe(false);
  });

  it('is false beside the bounds, even where a row of the instance carries on into the next', () => {
    expect(isOnInstance(instance, { x: 1, y: 2 })).toBe(false);
    expect(isOnInstance(instance, { x: 5, y: 1 })).toBe(false);
    expect(isOnInstance(instance, { x: 2, y: 0 })).toBe(false);
    expect(isOnInstance(instance, { x: 2, y: 3 })).toBe(false);
  });
});
