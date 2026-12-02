import { describe, expect, it } from 'vitest';

import type { GrayImage, RgbaImage } from '../types';
import { fillInput } from './fillInput';

/** A `width` × `height` image whose pixel i has red i, green 2i and blue 255 − i. */
function counting(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1)
    data.set([pixel, 2 * pixel, 255 - pixel, 255], pixel * 4);
  return { width, height, data };
}

function pendingAt(
  width: number,
  height: number,
  pixels: readonly number[],
  value = 255,
): GrayImage {
  const data = new Uint8Array(width * height);
  for (const pixel of pixels) data[pixel] = value;
  return { width, height, data };
}

const channel = (planes: Float32Array, index: number, side: number) =>
  Array.from(planes.subarray(index * side * side, (index + 1) * side * side));

/** A channel back in 8-bit levels, to a thousandth: the planes are 32-bit floats. */
const levels = (planes: Float32Array, index: number, side: number) =>
  channel(planes, index, side).map((v) => Math.round(v * 255 * 1000) / 1000);

describe('fillInput', () => {
  it('reads a crop of the model size pixel for pixel, as planar RGB in 0–1', () => {
    const image = counting(3, 2);
    const { image: planes, mask } = fillInput(
      image,
      pendingAt(3, 2, []),
      { x: 0, y: 0, width: 3, height: 2 },
      2,
    );
    // Two samples across three pixels: [0, 2) and [1, 3), each averaged.
    expect(channel(planes, 0, 2).map((v) => Math.round(v * 255 * 2))).toEqual([
      1, 3, 7, 9,
    ]);
    expect(channel(planes, 2, 2)[0]).toBeCloseTo((255 - 0.5) / 255, 6);
    expect(Array.from(mask)).toEqual([0, 0, 0, 0]);
  });

  it('averages the pixels a sample covers when the crop is larger than the model', () => {
    const image = counting(4, 4);
    const { image: planes } = fillInput(
      image,
      pendingAt(4, 4, []),
      { x: 0, y: 0, width: 4, height: 4 },
      2,
    );
    // Sample (0, 0) covers pixels 0, 1, 4 and 5: mean red 2.5, green 5.
    expect(levels(planes, 0, 2)).toEqual([2.5, 4.5, 10.5, 12.5]);
    expect(channel(planes, 1, 2)[3] * 255).toBeCloseTo(25, 4);
  });

  it('spreads a smaller crop over the model: each sample takes the one or two pixels under it', () => {
    const image = counting(2, 1);
    const { image: planes } = fillInput(
      image,
      pendingAt(2, 1, []),
      { x: 0, y: 0, width: 2, height: 1 },
      3,
    );
    // Along x, sample 0 covers pixel 0, sample 1 both, sample 2 pixel 1; every row reads the one row.
    expect(levels(planes, 0, 3).slice(0, 3)).toEqual([0, 0.5, 1]);
    expect(channel(planes, 0, 3).slice(6, 9)).toEqual(
      channel(planes, 0, 3).slice(0, 3),
    );
  });

  it('reads the crop where it lies in the picture', () => {
    const image = counting(5, 4);
    const { image: planes } = fillInput(
      image,
      pendingAt(5, 4, []),
      { x: 2, y: 1, width: 2, height: 2 },
      2,
    );
    expect(channel(planes, 0, 2).map((v) => Math.round(v * 255))).toEqual([
      7, 8, 12, 13,
    ]);
  });

  it('marks a sample as hole when any pixel under it is still to fill, from 128 on, and gives the model no colour there', () => {
    const image = counting(4, 4);
    const crop = { x: 0, y: 0, width: 4, height: 4 };
    const pending = pendingAt(4, 4, [5], 128);
    const { image: planes, mask } = fillInput(image, pending, crop, 2);
    expect(Array.from(mask)).toEqual([1, 0, 0, 0]);
    for (const index of [0, 1, 2]) {
      expect(channel(planes, index, 2)[0]).toBe(0);
      expect(channel(planes, index, 2)[1]).toBeGreaterThan(0);
    }
    const below = fillInput(image, pendingAt(4, 4, [5], 127), crop, 2);
    expect(Array.from(below.mask)).toEqual([0, 0, 0, 0]);
  });

  it('never lets a colour from under the hole reach the model', () => {
    const crop = { x: 0, y: 0, width: 4, height: 4 };
    const pending = pendingAt(4, 4, [0, 1, 4, 5, 10]);
    const dark = fillInput(counting(4, 4), pending, crop, 3);
    const bright = counting(4, 4);
    for (const pixel of [0, 1, 4, 5, 10])
      bright.data.set([255, 255, 255], pixel * 4);
    expect(fillInput(bright, pending, crop, 3)).toEqual(dark);
  });
});
