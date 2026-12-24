import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { mulberry32, standardNormal } from '../features/random';
import type { GrayImage } from '../types';
import {
  CLEAN_NOISE,
  denoiseRadius,
  NOISY_NOISE,
  noiseLevel,
} from './noiseLevel';

// The mask turns noise of one level into 6, and half of all normal values lie within 0.6745 standard deviations.
const MASK_MEDIAN = 6 * 0.6745;

function gray(
  width: number,
  height: number,
  at: (x: number, y: number) => number,
): GrayImage {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) data[y * width + x] = at(x, y);
  return { width, height, data };
}

describe('noiseLevel', () => {
  it('is 0 for a flat image, a plane and a ramp, which carry no noise', () => {
    expect(noiseLevel(gray(8, 8, () => 77))).toBe(0);
    expect(noiseLevel(gray(8, 8, (x) => x * 10))).toBe(0);
    expect(noiseLevel(gray(8, 8, (x, y) => x * 5 + y * 7))).toBe(0);
  });

  it('is the scaled response of the mask for a single bright point: 4 · value on a 3 × 3 image', () => {
    const point = gray(3, 3, (x, y) => (x === 1 && y === 1 ? 60 : 50));
    expect(noiseLevel(point)).toBeCloseTo(40 / MASK_MEDIAN, 12);
  });

  it('takes the median response over every 3 × 3 window, not the mean', () => {
    const point = gray(5, 3, (x, y) => (x === 2 && y === 1 ? 60 : 50));
    // The middle window sees the point in its centre (weight 4 → 40), the two beside it on their edge (weight −2 → 20).
    expect(noiseLevel(point)).toBeCloseTo(20 / MASK_MEDIAN, 12);
  });

  it('takes the lower of two middle responses', () => {
    // Two windows: the first sees the point in its centre (40), the second on its edge (20).
    const point = gray(4, 3, (x, y) => (x === 1 && y === 1 ? 60 : 50));
    expect(noiseLevel(point)).toBeCloseTo(20 / MASK_MEDIAN, 12);
  });

  it('reads the standard deviation of seeded noise to within 10 %', () => {
    for (const sigma of [3, 8, 16]) {
      const random = mulberry32(sigma);
      const noisy = gray(96, 96, () => 128 + sigma * standardNormal(random));
      expect(noiseLevel(noisy)).toBeGreaterThan(sigma * 0.9);
      expect(noiseLevel(noisy)).toBeLessThan(sigma * 1.1);
    }
  });

  it('is hardly raised by strong texture on a fifth of the picture', () => {
    const noisy = (texturedShare: number) => {
      const random = mulberry32(5);
      return gray(96, 96, (x, y) => {
        const textured = x < 96 * texturedShare;
        const texture = textured && ((x >> 1) + (y >> 1)) % 2 === 0 ? 80 : 0;
        return 90 + texture + 2 * standardNormal(random);
      });
    };
    expect(noiseLevel(noisy(0.2))).toBeLessThan(noiseLevel(noisy(0)) * 1.5);
    expect(noiseLevel(noisy(0.2))).toBeLessThan(CLEAN_NOISE);
    expect(noiseLevel(noisy(1))).toBeGreaterThan(NOISY_NOISE);
  });

  it('still reads the noise of a picture that is mostly clipped, black or white', () => {
    for (const clipped of [-60, 320]) {
      const random = mulberry32(6);
      const night = gray(96, 96, (x) =>
        Math.min(
          255,
          Math.max(0, (x < 72 ? clipped : 128) + 12 * standardNormal(random)),
        ),
      );
      expect(noiseLevel(night)).toBeGreaterThan(12 * 0.85);
      expect(noiseLevel(night)).toBeLessThan(12 * 1.15);
    }
  });

  it('measures the strongest response there is', () => {
    const checks = gray(9, 9, (x, y) => ((x + y) % 2 === 0 ? 1 : 254));
    expect(noiseLevel(checks)).toBeCloseTo((8 * 253) / MASK_MEDIAN, 9);
  });

  it('is 0 when every pixel is clipped', () => {
    expect(noiseLevel(gray(9, 9, (x, y) => ((x + y) % 2) * 255))).toBe(0);
  });

  it('has nothing to measure on an image smaller than the mask', () => {
    expect(noiseLevel(gray(2, 9, () => 5))).toBe(0);
    expect(noiseLevel(gray(9, 2, () => 5))).toBe(0);
  });

  it('never goes below 0 and is unchanged by a uniform brightening that clips nothing', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 36, maxLength: 36 }), (values) => {
        const image = {
          width: 6,
          height: 6,
          data: values.map((v) => 1 + v / 2),
        };
        const brighter = { ...image, data: image.data.map((v) => v + 100) };
        expect(noiseLevel(image)).toBeGreaterThanOrEqual(0);
        expect(noiseLevel(brighter)).toBeCloseTo(noiseLevel(image), 9);
      }),
    );
  });
});

describe('denoiseRadius', () => {
  it('leaves a clean photo alone', () => {
    expect(denoiseRadius(0)).toBe(0);
    expect(denoiseRadius(CLEAN_NOISE - 0.01)).toBe(0);
  });

  it('smooths one pixel from the clean limit up to the noisy one, then two', () => {
    expect(denoiseRadius(CLEAN_NOISE)).toBe(1);
    expect(denoiseRadius(NOISY_NOISE - 0.01)).toBe(1);
    expect(denoiseRadius(NOISY_NOISE)).toBe(2);
    expect(denoiseRadius(80)).toBe(2);
  });
});
