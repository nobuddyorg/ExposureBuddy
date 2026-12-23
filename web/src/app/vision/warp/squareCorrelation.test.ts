import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { mulberry32 } from '../features/random';
import { SEARCH_RADIUS, SQUARE } from './meshSquares';
import { centredPatch, correlationAt, searchOf } from './squareCorrelation';

const SPAN = SQUARE + 2 * SEARCH_RADIUS;
const LAST_PLACE = 2 * SEARCH_RADIUS;

/** Seeded values of 0–255 whose brightness and contrast change across the window, so every part of it has its own mean and spread. */
function unevenWindow(seed: number): Float64Array {
  const random = mulberry32(seed);
  return Float64Array.from({ length: SPAN * SPAN }, (_, at) => {
    const across = (at % SPAN) / SPAN;
    const down = Math.floor(at / SPAN) / SPAN;
    return Math.round(120 * across + 60 * down + random() * (20 + 55 * down));
  });
}

/** The window's values under the square at (left, top), row by row. */
function under(
  window: Float64Array,
  at: { readonly left: number; readonly top: number },
): number[] {
  return Array.from(
    { length: SQUARE * SQUARE },
    (_, pixel) =>
      window[
        (at.top + Math.floor(pixel / SQUARE)) * SPAN +
          at.left +
          (pixel % SQUARE)
      ],
  );
}

const meanOf = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Pearson's correlation, straight from its definition. */
function pearson(a: readonly number[], b: readonly number[]): number {
  const meanA = meanOf(a);
  const meanB = meanOf(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((value, at) => {
    ab += (value - meanA) * (b[at] - meanB);
    aa += (value - meanA) ** 2;
    bb += (b[at] - meanB) ** 2;
  });
  return ab / Math.sqrt(aa * bb);
}

/** The square at (left, top) of `window` with uniform noise of ±`amplitude` on top. */
function noisySquare(
  window: Float64Array,
  at: { readonly left: number; readonly top: number },
  amplitude: number,
): Uint8Array {
  const random = mulberry32(9);
  return Uint8Array.from(under(window, at), (value) =>
    Math.min(255, Math.max(0, value + (random() * 2 - 1) * amplitude)),
  );
}

describe('centredPatch', () => {
  it('takes the mean away and sums the rows above and below each row', () => {
    const pixels = Uint8Array.from(under(unevenWindow(1), { left: 3, top: 5 }));
    const patch = centredPatch(pixels);
    const mean = meanOf([...pixels]);
    const values = [...pixels].map((value) => value - mean);
    const sumOf = (list: readonly number[]) =>
      list.reduce((sum, value) => sum + value, 0);
    const squared = values.map((value) => value * value);
    expect(patch.values).toHaveLength(SQUARE * SQUARE);
    expect(patch.values[100]).toBeCloseTo(values[100], 9);
    expect(patch.squares).toBeCloseTo(sumOf(squared), 5);
    expect(patch.sumAbove).toHaveLength(SQUARE);
    expect(patch.squaresBelow).toHaveLength(SQUARE);
    for (const row of [0, 1, 20, SQUARE - 1]) {
      expect(patch.sumAbove[row]).toBeCloseTo(
        sumOf(values.slice(0, row * SQUARE)),
        6,
      );
      expect(patch.squaresBelow[row]).toBeCloseTo(
        sumOf(squared.slice(row * SQUARE)),
        5,
      );
    }
  });
});

describe('correlationAt', () => {
  it('is the correlation from the definition, at any place of an uneven window', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: LAST_PLACE }),
        fc.integer({ min: 0, max: LAST_PLACE }),
        fc.integer({ min: 1, max: 1000 }),
        (left, top, seed) => {
          const window = unevenWindow(seed);
          const square = noisySquare(window, { left: 8, top: 8 }, 30);
          const search = searchOf(centredPatch(square), window);
          expect(correlationAt(search, { left, top }, -1)).toBeCloseTo(
            pearson([...square], under(window, { left, top })),
            9,
          );
        },
      ),
      { numRuns: 30 },
    );
  });

  it('keeps a place just above what is asked for and gives up on one just below', () => {
    const window = unevenWindow(4);
    for (const at of [
      { left: 0, top: 0 },
      { left: 5, top: 11 },
      { left: LAST_PLACE, top: LAST_PLACE },
    ]) {
      const square = noisySquare(window, at, 45);
      const search = searchOf(centredPatch(square), window);
      const exact = pearson([...square], under(window, at));
      expect(exact).toBeGreaterThan(0.7);
      expect(exact).toBeLessThan(0.95);
      expect(correlationAt(search, at, exact - 1e-6)).toBeCloseTo(exact, 9);
      expect(correlationAt(search, at, exact + 0.01)).toBe(0);
    }
  });

  /** Alternating columns of 0 and 100: the mean is a whole number, so every sum below is exact. */
  const striped = Uint8Array.from(
    { length: SQUARE * SQUARE },
    (_, pixel) => (pixel % 2) * 100,
  );

  it('keeps a perfect copy even when nothing less is asked for', () => {
    const copy = Float64Array.from(
      { length: SPAN * SPAN },
      (_, at) => ((at % SPAN) % 2) * 100,
    );
    const search = searchOf(centredPatch(striped), copy);
    expect(correlationAt(search, { left: 4, top: 3 }, 1)).toBe(1);
  });

  it('is 0 on a flat stretch of the window', () => {
    const flat = new Float64Array(SPAN * SPAN).fill(90);
    const search = searchOf(centredPatch(striped), flat);
    expect(correlationAt(search, { left: 4, top: 4 }, -1)).toBe(0);
  });
});
