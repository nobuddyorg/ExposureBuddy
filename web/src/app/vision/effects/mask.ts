import { boxBlurGray } from '../image/blur';
import { indices } from '../indices';
import { bilinearTaps, sampleBilinear } from './bilinear';
import type { GrayImage, Rect, Size } from '../types';

const HALF = 128;

/** The share of pixels, 0–1, that are more inside the mask than out. */
export function maskCoverage(mask: GrayImage): number {
  const inside = mask.data.reduce(
    (count, value) => count + (value >= HALF ? 1 : 0),
    0,
  );
  return inside / mask.data.length;
}

/** Both masks at once, of one size: 255 where either is 128 or more, else 0. */
export function maskUnion(first: GrayImage, second: GrayImage): GrayImage {
  return {
    width: first.width,
    height: first.height,
    data: first.data.map((value, pixel) =>
      value >= HALF || second.data[pixel] >= HALF ? 255 : 0,
    ),
  };
}

/** Grows every set area by `radius` pixels (a square structuring element), as two separable maximum passes. */
export function dilateMask(mask: GrayImage, radius: number): GrayImage {
  const { width, height } = mask;
  const alongRows = new Uint8Array(mask.data.length);
  for (const y of indices(height)) {
    for (const x of indices(width)) {
      let largest = 0;
      for (
        let k = Math.max(0, x - radius);
        k <= Math.min(width - 1, x + radius);
        k += 1
      )
        largest = Math.max(largest, mask.data[y * width + k]);
      alongRows[y * width + x] = largest;
    }
  }
  const grown = new Uint8Array(mask.data.length);
  for (const x of indices(width)) {
    for (const y of indices(height)) {
      let largest = 0;
      for (
        let k = Math.max(0, y - radius);
        k <= Math.min(height - 1, y + radius);
        k += 1
      )
        largest = Math.max(largest, alongRows[k * width + x]);
      grown[y * width + x] = largest;
    }
  }
  return { width, height, data: grown };
}

/** `mask` stretched to `size` with bilinear interpolation, so a coarse mask gets soft edges at the size it is used at. */
export function resizeMask(mask: GrayImage, size: Size): GrayImage {
  const data = new Uint8Array(size.width * size.height);
  const rows = bilinearTaps(size.height, mask.height);
  const columns = bilinearTaps(size.width, mask.width);
  const read = (y: number, x: number) => mask.data[y * mask.width + x];
  for (const y of indices(size.height)) {
    for (const x of indices(size.width)) {
      data[y * size.width + x] = Math.round(
        sampleBilinear(read, rows[y], columns[x]),
      );
    }
  }
  return { ...size, data };
}

/** Softens the edge of `mask` over about `radius` pixels: two box blurs, which approximate a Gaussian. */
export function featherMask(mask: GrayImage, radius: number): GrayImage {
  return boxBlurGray(boxBlurGray(mask, radius), radius);
}

/** The smallest rectangle holding every non-zero pixel, grown by `margin` and kept inside the image; null for an empty mask. */
export function maskBounds(mask: GrayImage, margin: number): Rect | null {
  const { width, height, data } = mask;
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (const y of indices(height)) {
    for (const x of indices(width)) {
      if (data[y * width + x] === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;
  return growRect(
    { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    margin,
    { width, height },
  );
}

/** `rect` grown by `margin` on every side, kept inside a `bounds`-sized image. */
export function growRect(rect: Rect, margin: number, bounds: Size): Rect {
  const left = Math.max(0, rect.x - margin);
  const top = Math.max(0, rect.y - margin);
  const right = Math.min(bounds.width, rect.x + rect.width + margin);
  const bottom = Math.min(bounds.height, rect.y + rect.height + margin);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
