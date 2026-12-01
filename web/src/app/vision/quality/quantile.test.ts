import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { quantile } from './quantile';

describe('quantile', () => {
  it('is the middle value of an odd list, whatever its order', () => {
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
  });

  it('is halfway between the two middle values of an even list', () => {
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5);
  });

  it('sorts by value, not as text', () => {
    expect(quantile([10, 9, 100], 0.5)).toBe(10);
  });

  it('runs linearly between the ranks', () => {
    const values = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(quantile(values, 0.9)).toBe(90);
    expect(quantile(values, 0.25)).toBe(25);
    expect(quantile([0, 10], 0.3)).toBeCloseTo(3, 12);
  });

  it('is the smallest value at 0 and the largest at 1', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1 }),
        (values) => {
          expect(quantile(values, 0)).toBe(Math.min(...values));
          expect(quantile(values, 1)).toBe(Math.max(...values));
        },
      ),
    );
  });

  it('refuses an empty list', () => {
    expect(() => quantile([], 0.5)).toThrow(RangeError);
    expect(() => quantile([], 0.5)).toThrow(
      'A quantile needs at least one value.',
    );
  });
});
