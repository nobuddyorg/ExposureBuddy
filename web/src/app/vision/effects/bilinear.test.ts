import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { bilinearTaps, sampleBilinear } from './bilinear';

describe('bilinearTaps', () => {
  it('puts each of two samples a quarter into its pair when doubling, clamped at the ends', () => {
    expect(bilinearTaps(4, 2)).toEqual([
      { low: 0, high: 1, fraction: 0 },
      { low: 0, high: 1, fraction: 0.25 },
      { low: 0, high: 1, fraction: 0.75 },
      { low: 1, high: 1, fraction: 0 },
    ]);
  });

  it('lands between two source samples when halving', () => {
    expect(bilinearTaps(2, 4)).toEqual([
      { low: 0, high: 1, fraction: 0.5 },
      { low: 2, high: 3, fraction: 0.5 },
    ]);
  });

  it('is every sample exactly at the same length', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 300 }), (length) => {
        const taps = bilinearTaps(length, length);
        taps.forEach((tap, index) => {
          expect(tap.low).toBe(index);
          expect(tap.fraction).toBe(0);
        });
      }),
    );
  });

  it('stays inside the source with a fraction in [0, 1)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 400 }),
        fc.integer({ min: 1, max: 400 }),
        (target, source) => {
          for (const tap of bilinearTaps(target, source)) {
            expect(tap.low).toBeGreaterThanOrEqual(0);
            expect(tap.high).toBeLessThan(source);
            expect(tap.high - tap.low).toBeLessThanOrEqual(1);
            expect(tap.fraction).toBeGreaterThanOrEqual(0);
            expect(tap.fraction).toBeLessThan(1);
          }
        },
      ),
    );
  });
});

describe('sampleBilinear', () => {
  const grid = [
    [0, 10],
    [100, 1000],
  ];
  const read = (y: number, x: number) => grid[y][x];

  it('weights the four corners by the row and column fractions', () => {
    const row = { low: 0, high: 1, fraction: 0.25 };
    const column = { low: 0, high: 1, fraction: 0.5 };
    // Top 5, bottom 550; a quarter of the way down.
    expect(sampleBilinear(read, row, column)).toBe(141.25);
  });

  it('is the corner itself at fraction 0', () => {
    const at = (low: number) => ({ low, high: 1, fraction: 0 });
    expect(sampleBilinear(read, at(0), at(0))).toBe(0);
    expect(sampleBilinear(read, at(0), at(1))).toBe(10);
    expect(sampleBilinear(read, at(1), at(0))).toBe(100);
    expect(sampleBilinear(read, at(1), at(1))).toBe(1000);
  });

  it('reads along the row when only the column moves, and down the column when only the row does', () => {
    const still = { low: 0, high: 1, fraction: 0 };
    const moved = { low: 0, high: 1, fraction: 0.75 };
    expect(sampleBilinear(read, still, moved)).toBe(7.5);
    expect(sampleBilinear(read, moved, still)).toBe(75);
  });
});
