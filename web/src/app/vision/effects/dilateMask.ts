import { indices } from '../indices';
import type { GrayImage } from '../types';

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
