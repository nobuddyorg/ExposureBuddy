import { applyHomography, invertHomography } from '../geometry/homography';
import { indices } from '../indices';
import { containsPoint } from '../containsPoint';
import type { GrayImage, Homography, Point, Size } from '../types';
import { isOnInstance, type InstanceMask } from './instanceMask';

/** The inverse of `homography`; throws when it is singular. */
function inverted(homography: Homography): Homography {
  const inverse = invertHomography(homography);
  if (inverse === null) throw new Error('The homography is singular.');
  return inverse;
}

/** The source pixel nearest to where `inverse` (target → source) takes the target pixel at `x, y`. */
function nearestSource(inverse: Homography, x: number, y: number): Point {
  const { x: sourceX, y: sourceY } = applyHomography(inverse, { x, y });
  return { x: Math.round(sourceX), y: Math.round(sourceY) };
}

/**
 * `mask` moved through `homography` (source → target, in the mask's own pixel coordinates) onto a same-sized target by nearest
 * neighbour; what falls outside the source is 0. Throws when the homography is singular.
 */
export function warpMask(mask: GrayImage, homography: Homography): GrayImage {
  const inverse = inverted(homography);
  const { width, height } = mask;
  const whole = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height);
  for (const y of indices(height)) {
    for (const x of indices(width)) {
      const source = nearestSource(inverse, x, y);
      if (!containsPoint(whole, source)) continue;
      data[y * width + x] = mask.data[source.y * width + source.x];
    }
  }
  return { width, height, data };
}

/**
 * The pixels (row-major offsets) of a `size` image that `instance` covers once moved through `homography` (source → target, in the
 * photo's pixel coordinates), by nearest neighbour as `warpMask` moves a mask, read only over the box its widened corners land in.
 * Throws when the homography is singular.
 */
export function placedPixels(
  instance: InstanceMask,
  homography: Homography,
  size: Size,
): number[] {
  const inverse = inverted(homography);
  const { bounds } = instance;
  // A source pixel takes every target that rounds onto it, so the box widens by a pixel on each side.
  const corners = [
    { x: bounds.x - 1, y: bounds.y - 1 },
    { x: bounds.x + bounds.width, y: bounds.y - 1 },
    { x: bounds.x - 1, y: bounds.y + bounds.height },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ].map((corner) => applyHomography(homography, corner));
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const left = Math.max(0, Math.floor(Math.min(...xs)));
  const top = Math.max(0, Math.floor(Math.min(...ys)));
  const right = Math.min(size.width - 1, Math.ceil(Math.max(...xs)));
  const bottom = Math.min(size.height - 1, Math.ceil(Math.max(...ys)));
  const pixels: number[] = [];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (isOnInstance(instance, nearestSource(inverse, x, y)))
        pixels.push(y * size.width + x);
    }
  }
  return pixels;
}
