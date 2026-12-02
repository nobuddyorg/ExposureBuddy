import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { rectMask } from '../effects/effects.test-support';
import { maskFromRuns } from './pixelRuns';

const size = { width: 4, height: 3 };

describe('maskFromRuns', () => {
  it('sets every pixel of every run, row-major, and nothing else', () => {
    expect([...maskFromRuns([1, 2, 6, 3, 11, 1], size).data]).toEqual([
      0, 255, 255, 0, 0, 0, 255, 255, 255, 0, 0, 255,
    ]);
  });

  it('is empty without runs and keeps the size', () => {
    expect(maskFromRuns([], size)).toEqual({
      ...size,
      data: new Uint8Array(12),
    });
  });

  it('takes a run that ends on the last pixel or covers the whole image', () => {
    expect(maskFromRuns([0, 12], size).data.every((v) => v === 255)).toBe(true);
    expect(maskFromRuns([11, 1], size).data[11]).toBe(255);
  });

  it('refuses an odd count of numbers', () => {
    expect(() => maskFromRuns([1, 2, 3], size)).toThrow(
      '3 numbers do not make pairs of runs.',
    );
  });

  it.each([
    ['past the end', [10, 3]],
    ['before the start', [-1, 2]],
    ['of no pixels', [2, 0]],
    ['of a fraction of a pixel', [2, 1.5]],
    ['from a fraction of a pixel', [2.5, 1]],
  ])('refuses a run %s', (_, runs) => {
    expect(() => maskFromRuns(runs, size)).toThrow(
      `The run of ${runs[1]} from ${runs[0]} is not inside a 4 × 3 image.`,
    );
  });

  it('draws a rectangle given as one run per row', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 12 }),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        (width, height, left, top, right, bottom) => {
          const rect = {
            x: left % width,
            y: top % height,
            width: 1 + (right % (width - (left % width))),
            height: 1 + (bottom % (height - (top % height))),
          };
          const runs = Array.from({ length: rect.height }, (_, row) => [
            (rect.y + row) * width + rect.x,
            rect.width,
          ]).flat();
          expect(maskFromRuns(runs, { width, height })).toEqual(
            rectMask(width, height, rect),
          );
        },
      ),
    );
  });
});
