import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GrayImage } from '../types';
import { laplacianVariance } from './laplacianVariance';

function gray(
  width: number,
  height: number,
  valueAt: (x: number, y: number) => number,
): GrayImage {
  const data = new Uint8Array(width * height).map((_, at) =>
    valueAt(at % width, Math.floor(at / width)),
  );
  return { width, height, data };
}

describe('laplacianVariance', () => {
  it('is the variance of the Laplacian over the pixels inside the rectangle, its border only as neighbours', () => {
    // A 5 × 5 rectangle at (2, 1) with one bright pixel in its middle; bright pixels outside it and on its border must not count.
    const image = gray(9, 8, (x, y) => {
      if (x === 4 && y === 3) return 90;
      if (x === 0 || y === 7 || x === 8) return 255;
      return 0;
    });
    // Its interior 3 × 3: Laplacian −360 once, 90 four times, 0 four times; the mean is 0.
    expect(
      laplacianVariance(image, { x: 2, y: 1, width: 5, height: 5 }),
    ).toBeCloseTo((360 ** 2 + 4 * 90 ** 2) / 9, 10);
  });

  it('is the squared Laplacian of a one-pixel checkerboard, whose values are ±4 × the contrast', () => {
    const checkerboard = gray(8, 7, (x, y) => ((x + y) % 2 === 0 ? 0 : 255));
    // 6 × 5 interior pixels: 15 of each colour, so the mean is 0.
    expect(
      laplacianVariance(checkerboard, { x: 0, y: 0, width: 8, height: 7 }),
    ).toBe(1020 ** 2);
    // 3 × 3 interior: five +1020 and four −1020 around a mean of 1020 / 9.
    expect(
      laplacianVariance(checkerboard, { x: 1, y: 1, width: 5, height: 5 }),
    ).toBeCloseTo(1020 ** 2 - (1020 / 9) ** 2, 6);
  });

  it('is 0 where the Laplacian is the same everywhere: a flat area or a parabola', () => {
    const whole = { x: 0, y: 0, width: 9, height: 6 };
    expect(
      laplacianVariance(
        gray(9, 6, () => 77),
        whole,
      ),
    ).toBe(0);
    expect(
      laplacianVariance(
        gray(9, 6, (x) => 3 * x * x),
        whole,
      ),
    ).toBe(0);
  });

  it('is 0 for a rectangle with no interior', () => {
    const noisy = gray(6, 6, (x, y) => (x * 37 + y * 91) % 256);
    expect(laplacianVariance(noisy, { x: 1, y: 1, width: 2, height: 4 })).toBe(
      0,
    );
    expect(laplacianVariance(noisy, { x: 1, y: 1, width: 4, height: 2 })).toBe(
      0,
    );
  });

  it('ignores a change of brightness', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), (offset) => {
        const pattern = (x: number, y: number) => ((x * 7 + y * 13) % 11) * 10;
        const rect = { x: 1, y: 2, width: 6, height: 5 };
        expect(
          laplacianVariance(
            gray(8, 8, (x, y) => pattern(x, y) + offset),
            rect,
          ),
        ).toBeCloseTo(laplacianVariance(gray(8, 8, pattern), rect), 8);
      }),
    );
  });

  it('refuses a rectangle outside the image', () => {
    expect(() =>
      laplacianVariance(
        gray(4, 4, () => 0),
        {
          x: 2,
          y: 0,
          width: 3,
          height: 3,
        },
      ),
    ).toThrow(RangeError);
  });
});
