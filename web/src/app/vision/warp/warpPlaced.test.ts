import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  saneHomographyArbitrary,
  translationHomography,
} from '../geometry/homography.test-support';
import {
  composeHomographies,
  identityHomography,
  invertHomography,
} from '../geometry/homography';
import { rowOf } from '../image/banded';
import type { AlignedFrame, RgbaImage } from '../types';
import { flatMesh, type DisplacementMesh } from './mesh';
import { SOFT_KERNEL, warpPlaced, warpRgba } from './warp';

// Distinct values per pixel in every channel, so any misplaced sample shows.
const SOURCE: RgbaImage = (() => {
  const width = 24;
  const height = 16;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      data.set(
        [x * 10, y * 15, (x * 7 + y * 11) % 256, 255],
        (y * width + x) * 4,
      );
  return { width, height, data };
})();

const meshOf = (
  columns: number,
  dx: readonly number[],
  dy: readonly number[],
): DisplacementMesh => ({
  columns,
  rows: dx.length / columns,
  dx: Float32Array.from(dx),
  dy: Float32Array.from(dy),
});

function pixels(frame: AlignedFrame): number[][] {
  return Array.from({ length: frame.image.height }, (_, y) =>
    Array.from(rowOf(frame.image, y)),
  );
}

describe('warpPlaced', () => {
  it('warps exactly as the homography alone under a flat mesh', () => {
    fc.assert(
      fc.property(saneHomographyArbitrary, (homography) => {
        const plain = warpRgba(SOURCE, homography, SOURCE, SOFT_KERNEL);
        const placed = warpPlaced(
          SOURCE,
          { homography, mesh: flatMesh(3, 2), kernel: SOFT_KERNEL },
          SOURCE,
        );
        expect(pixels(placed)).toEqual(pixels(plain));
        expect(placed.spans).toEqual(plain.spans);
      }),
      { numRuns: 20 },
    );
  });

  it('moves every pixel by a mesh that shifts every node alike, as a translation would', () => {
    const mesh = meshOf(2, [1.5, 1.5, 1.5, 1.5], [-2.25, -2.25, -2.25, -2.25]);
    const placed = warpPlaced(
      SOURCE,
      { homography: identityHomography(), mesh, kernel: SOFT_KERNEL },
      SOURCE,
    );
    // The reference's p shows the frame at p + (1.5, −2.25): the frame moved by (−1.5, 2.25).
    const moved = warpRgba(
      SOURCE,
      translationHomography(-1.5, 2.25),
      SOURCE,
      SOFT_KERNEL,
    );
    expect(placed.spans).toEqual(moved.spans);
    const a = pixels(placed).flat();
    const b = pixels(moved).flat();
    a.forEach((value, index) =>
      expect(Math.abs(value - b[index])).toBeLessThanOrEqual(1),
    );
  });

  it('moves the pixels before the homography, perspective included', () => {
    const homography = Float64Array.of(
      1.03,
      0.06,
      0.8,
      -0.05,
      0.98,
      0.6,
      0.004,
      -0.003,
      1,
    );
    const mesh = meshOf(1, [0.75], [-1.25]);
    const placed = warpPlaced(
      SOURCE,
      { homography, mesh, kernel: SOFT_KERNEL },
      SOURCE,
    );
    // Reading the frame at H⁻¹(p + d) is warping by the homography followed by a move of −d.
    const moved = warpRgba(
      SOURCE,
      composeHomographies(translationHomography(-0.75, 1.25), homography),
      SOURCE,
      SOFT_KERNEL,
    );
    expect(placed.spans).toEqual(moved.spans);
    const a = pixels(placed).flat();
    const b = pixels(moved).flat();
    a.forEach((value, index) =>
      expect(Math.abs(value - b[index])).toBeLessThanOrEqual(1),
    );
  });

  it('shifts each side of the frame by its own node', () => {
    // Nodes at x 5.5 and 17.5: the left stays, the right samples two columns on.
    const mesh = meshOf(2, [0, 2], [0, 0]);
    const placed = warpPlaced(
      SOURCE,
      { homography: identityHomography(), mesh, kernel: SOFT_KERNEL },
      SOURCE,
    );
    const row = rowOf(placed.image, 8);
    const plain = rowOf(
      warpRgba(SOURCE, identityHomography(), SOURCE, SOFT_KERNEL).image,
      8,
    );
    expect(Array.from(row.subarray(0, 18))).toEqual(
      Array.from(plain.subarray(0, 18)),
    );
    expect(Array.from(row.subarray(18 * 3, 18 * 3 + 3))).toEqual(
      Array.from(plain.subarray(20 * 3, 20 * 3 + 3)),
    );
    // Columns 22 and 23 would read past the source: the row ends at 22.
    expect(placed.spans.end[8]).toBe(22);
    expect(placed.spans.start[8]).toBe(0);
  });

  it('leaves a pixel uncovered whose shifted point lies behind the camera', () => {
    // Target → source has w = 1 − 0.5x: from x = 2 on, w ≤ 0.
    const homography = invertHomography(
      new Float64Array([1, 0, -5, 0, 1, 0, -0.5, 0, 1]),
    );
    if (homography === null) throw new Error('invertible');
    const mesh = meshOf(1, [0.25], [0]);
    const placed = warpPlaced(
      SOURCE,
      { homography, mesh, kernel: SOFT_KERNEL },
      SOURCE,
    );
    expect(placed.spans.end[0]).toBeLessThanOrEqual(placed.spans.start[0]);
  });

  it('warps only the rows asked for, the same as a whole meshed warp there', () => {
    const placement = {
      homography: translationHomography(0.5, -0.25),
      mesh: meshOf(2, [0.5, -0.5, 1, 0], [0.25, 0, -0.75, 0.5]),
      kernel: SOFT_KERNEL,
    };
    const whole = warpPlaced(SOURCE, placement, SOURCE);
    const part = warpPlaced(SOURCE, placement, {
      ...SOURCE,
      rows: { start: 4, end: 9 },
    });
    for (let y = 4; y < 9; y += 1) {
      expect(Array.from(rowOf(part.image, y))).toEqual(
        Array.from(rowOf(whole.image, y)),
      );
      expect(part.spans.start[y]).toBe(whole.spans.start[y]);
      expect(part.spans.end[y]).toBe(whole.spans.end[y]);
    }
    expect(part.spans.end[3]).toBe(0);
  });
});
