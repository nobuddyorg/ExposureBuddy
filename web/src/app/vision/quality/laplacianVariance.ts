import { indices } from '../indices';
import type { GrayImage, Rect } from '../types';
import { requireInside } from './rect';

/**
 * The variance of the 4-neighbour Laplacian over the pixels of `rect` whose four neighbours lie in `rect` too; 0 when none do.
 * Unlike image/sharpness.ts it is not divided by the pixels' variance: the stack and the reference it is compared with share one exposure.
 */
export function laplacianVariance(image: GrayImage, rect: Rect): number {
  requireInside(image, rect);
  const { width, data } = image;
  const rows = indices(Math.max(0, rect.height - 2)).map(
    (row) => rect.y + 1 + row,
  );
  const columns = indices(Math.max(0, rect.width - 2)).map(
    (column) => rect.x + 1 + column,
  );
  const laplacians = rows.flatMap((y) =>
    columns.map((x) => {
      const at = y * width + x;
      return (
        data[at - 1] +
        data[at + 1] +
        data[at - width] +
        data[at + width] -
        4 * data[at]
      );
    }),
  );
  if (laplacians.length === 0) return 0;
  const mean =
    laplacians.reduce((sum, laplacian) => sum + laplacian, 0) /
    laplacians.length;
  return (
    laplacians.reduce((sum, laplacian) => sum + (laplacian - mean) ** 2, 0) /
    laplacians.length
  );
}
