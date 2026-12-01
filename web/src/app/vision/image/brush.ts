import { indices } from '../indices';
import type { GrayImage, Point } from '../types';

/** One dab or drag of a round brush, in the mask's own cells: a cell's centre is at (x + 0.5, y + 0.5). */
export interface BrushStroke {
  readonly from: Point;
  /** The same as `from` for a single dab. */
  readonly to: Point;
  /** Cells whose centre lies within this distance of the segment are painted. */
  readonly radius: number;
  /** What the painted cells become, 0–255. */
  readonly value: number;
}

/**
 * Paints `stroke` into `mask` in place: every cell whose centre lies within the radius of the segment from → to takes the value.
 * It visits every cell, so its cost is the mask's size, not the brush's: a quarter-resolution mask of 2400 px is 270,000 cells.
 */
export function paintStroke(mask: GrayImage, stroke: BrushStroke): void {
  const { from, to, radius, value } = stroke;
  const alongX = to.x - from.x;
  const alongY = to.y - from.y;
  const lengthSquared = alongX * alongX + alongY * alongY;
  const radiusSquared = radius * radius;
  const columns = indices(mask.width);
  for (const y of indices(mask.height)) {
    for (const x of columns) {
      const offsetX = x + 0.5 - from.x;
      const offsetY = y + 0.5 - from.y;
      // Where along the segment the centre is nearest, 0 at `from`, 1 at `to`; a dab has no length to project onto.
      const along =
        lengthSquared === 0
          ? 0
          : Math.min(
              1,
              Math.max(
                0,
                (offsetX * alongX + offsetY * alongY) / lengthSquared,
              ),
            );
      const gapX = offsetX - along * alongX;
      const gapY = offsetY - along * alongY;
      if (gapX * gapX + gapY * gapY <= radiusSquared)
        mask.data[y * mask.width + x] = value;
    }
  }
}
