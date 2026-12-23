import { indices } from '../indices';
import type { GrayImage } from '../types';

/**
 * How crisp `image` is: the variance of the 4-neighbour Laplacian over the interior, divided by the variance of the pixels there.
 * Motion or focus blur flattens the Laplacian far more than the pixels, and the ratio ignores exposure: scaling the pixels scales
 * both variances alike. 0 for an image without interior or without contrast.
 */
export function sharpness(image: GrayImage): number {
  const { width, height, data } = image;
  // Sums of integers, so exact; scaled by the count, which cancels in the ratio, a variance is count × Σx² − (Σx)².
  let sum = 0;
  let squares = 0;
  let edgeSum = 0;
  let edgeSquares = 0;
  const columns = indices(width - 2);
  for (const y of indices(height - 2)) {
    const row = (y + 1) * width + 1;
    for (const x of columns) {
      const at = row + x;
      const pixel = data[at];
      const laplacian =
        data[at - 1] +
        data[at + 1] +
        data[at - width] +
        data[at + width] -
        4 * pixel;
      sum += pixel;
      squares += pixel * pixel;
      edgeSum += laplacian;
      edgeSquares += laplacian * laplacian;
    }
  }
  const count = (width - 2) * (height - 2);
  const pixelSpread = count * squares - sum * sum;
  // No contrast, or no interior: a side below 3 leaves nothing to sum.
  if (pixelSpread === 0) return 0;
  return (count * edgeSquares - edgeSum * edgeSum) / pixelSpread;
}
