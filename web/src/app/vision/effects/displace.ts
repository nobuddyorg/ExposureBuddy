import type { Rect } from '../types';
import { emptyLayer, type Layer } from './layer';

const RGBA = 4;

/** Where the pixels of one row take their colour from, relative to themselves; one entry per column of the region. */
export interface RowOffsets {
  readonly x: Float64Array;
  readonly y: Float64Array;
}

/** `layer` re-sampled inside `region`: the pixel at (x, y) takes what lies at (x, y) + its offset, bilinearly; `offsetsOfRow` fills in those of row y. */
export function displaceLayer(
  layer: Layer,
  region: Rect,
  offsetsOfRow: (y: number, offsets: RowOffsets) => void,
): Layer {
  const { width, height, data } = layer;
  const result = emptyLayer(width, height);
  const offsets = {
    x: new Float64Array(region.width),
    y: new Float64Array(region.width),
  };
  for (let py = region.y; py < region.y + region.height; py += 1) {
    offsetsOfRow(py, offsets);
    for (let column = 0; column < region.width; column += 1) {
      const px = region.x + column;
      const sx = Math.min(width - 1, Math.max(0, px + offsets.x[column]));
      const sy = Math.min(height - 1, Math.max(0, py + offsets.y[column]));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const topLeft = (y0 * width + x0) * RGBA;
      const topRight = (y0 * width + x1) * RGBA;
      const bottomLeft = (y1 * width + x0) * RGBA;
      const bottomRight = (y1 * width + x1) * RGBA;
      const target = (py * width + px) * RGBA;
      for (let channel = 0; channel < RGBA; channel += 1) {
        const top =
          data[topLeft + channel] * (1 - fx) + data[topRight + channel] * fx;
        const bottom =
          data[bottomLeft + channel] * (1 - fx) +
          data[bottomRight + channel] * fx;
        result.data[target + channel] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return result;
}
