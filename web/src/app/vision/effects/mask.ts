import { boxBlurGray } from '../image/blur';
import { indices } from '../indices';
import { gridTaps, stretchRows } from './bilinear';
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

/**
 * `mask` stretched to `size` with bilinear interpolation, so a coarse mask gets soft edges at the size it is used at;
 * only its part inside `part` (all of it by default), as an image of that size.
 */
export function resizeMask(
  mask: GrayImage,
  size: Size,
  part: Rect = { x: 0, y: 0, width: size.width, height: size.height },
): GrayImage {
  const { width, height } = part;
  const data = new Uint8Array(width * height);
  const { rows, columns } = gridTaps(mask, size);
  const places = indices(width);
  stretchRows(
    {
      data: mask.data,
      start: 0,
      stride: mask.width,
      step: 1,
      rows: rows.slice(part.y, part.y + height),
      columns: columns.slice(part.x, part.x + width),
    },
    (row, y) => {
      for (const x of places) data[y * width + x] = Math.round(row[x]);
    },
  );
  return { width, height, data };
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
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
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
