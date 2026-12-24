import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { distanceAtRank, medianOfSorted, sortBytes } from './sortBytes';

const bytes = fc.uint8Array({ minLength: 1, maxLength: 40 });

describe('sortBytes', () => {
  it('sorts the first `count` values and leaves the rest', () => {
    fc.assert(
      fc.property(bytes, fc.nat(39), (values, rest) => {
        const count = Math.max(1, values.length - rest);
        const expected = Uint8Array.from(values);
        expected.subarray(0, count).sort();
        sortBytes(values, count);
        expect(values).toEqual(expected);
      }),
    );
  });
});

describe('medianOfSorted', () => {
  it('is the middle of an odd run and the rounded mean of the two middle values of an even one', () => {
    const sorted = Uint8Array.of(1, 5, 8, 20, 30);
    expect(medianOfSorted(sorted, 0, 5)).toBe(8);
    expect(medianOfSorted(sorted, 1, 5)).toBe(14);
    expect(medianOfSorted(sorted, 1, 3)).toBe(7);
  });
});

describe('distanceAtRank', () => {
  it('reads the first `count` values alone, whatever a longer array holds behind them', () => {
    const sorted = Uint8Array.of(10, 40, 90, 41, 41, 41);
    const at = (rank: number) =>
      distanceAtRank(sorted, 3, { center: 40, rank });
    expect([at(0), at(1), at(2)]).toEqual([0, 30, 50]);
  });

  it('is the distance a sort of all distances puts at that rank', () => {
    fc.assert(
      fc.property(
        bytes,
        fc.integer({ min: 0, max: 255 }),
        fc.nat(39),
        (values, center, pick) => {
          const sorted = values.toSorted();
          const rank = pick % values.length;
          const distances = Array.from(values, (value) =>
            Math.abs(value - center),
          ).sort((one, other) => one - other);
          expect(distanceAtRank(sorted, values.length, { center, rank })).toBe(
            distances[rank],
          );
        },
      ),
    );
  });
});
