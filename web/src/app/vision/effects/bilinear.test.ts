import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  bilinearTaps,
  gridTaps,
  sampleBilinear,
  stretchedBounds,
  stretchRows,
} from './bilinear';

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

describe('stretchedBounds', () => {
  // Across, a doubled grid of three: its pixels read samples 0–1, 0–1, 0–1, 1–2, 1–2 and 2–2. Down, four rows as they are.
  const taps = gridTaps({ width: 3, height: 4 }, { width: 6, height: 4 });
  const across = (x: number, width: number) => {
    const bounds = stretchedBounds({ x, y: 1, width, height: 1 }, taps);
    return [bounds.x, bounds.width];
  };

  it('holds every column that reads a sample of the area, and no other', () => {
    expect(across(0, 1)).toEqual([0, 3]);
    expect(across(1, 1)).toEqual([0, 5]);
    expect(across(2, 1)).toEqual([3, 3]);
    expect(across(0, 3)).toEqual([0, 6]);
  });

  it('holds the rows that do, the one above included, which reads its next', () => {
    const { y, height } = stretchedBounds(
      { x: 0, y: 2, width: 3, height: 1 },
      taps,
    );
    expect([y, height]).toEqual([1, 2]);
  });

  it('is empty when the pixels step over the area', () => {
    const shrunk = gridTaps({ width: 9, height: 9 }, { width: 1, height: 1 });
    const { width, height } = stretchedBounds(
      { x: 0, y: 6, width: 2, height: 2 },
      shrunk,
    );
    expect([width, height]).toEqual([0, 0]);
  });
});

describe('stretchRows', () => {
  const side = fc.integer({ min: 1, max: 9 });

  it('gives every pixel what sampleBilinear gives it, from samples apart in a larger array', () => {
    fc.assert(
      fc.property(
        fc.record({ width: side, height: side }),
        fc.record({ width: side, height: side }),
        fc.record({
          start: fc.nat(5),
          step: fc.integer({ min: 1, max: 4 }),
          gap: fc.nat(3),
        }),
        fc.integer({ min: 1, max: 198 }),
        (from, to, { start, step, gap }, factor) => {
          const stride = from.width * step + gap;
          const data = Int32Array.from(
            { length: start + from.height * stride },
            (_, at) => ((at * factor) % 199) - 99,
          );
          const { rows, columns } = gridTaps(from, to);
          const stretched: number[][] = [];
          stretchRows(
            { data, start, stride, step, rows, columns },
            (row, y) => {
              stretched[y] = [...row];
            },
          );
          const read = (y: number, x: number) =>
            data[start + y * stride + x * step];
          expect(stretched).toEqual(
            rows.map((row) =>
              columns.map((column) => sampleBilinear(read, row, column)),
            ),
          );
        },
      ),
    );
  });
});
