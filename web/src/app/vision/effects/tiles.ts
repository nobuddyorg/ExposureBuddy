import { indices } from '../indices';
import type { Rect, Size } from '../types';

/** How hard the people are looked for: `thorough` also reads the photo in tiles at the model's own size, to find people far away. */
export type DetectionDetail = 'fast' | 'thorough';
export const DETECTION_DETAILS: readonly DetectionDetail[] = [
  'fast',
  'thorough',
];

/** Neighbouring tiles share this share of their side, so a person cut by one tile's edge is whole in the next. */
const TILE_OVERLAP = 0.25;

/** Start and length of each window along one axis: `length` itself when it fits one window, else evenly spread overlapping ones. */
function spansAlong(length: number, window: number) {
  if (length <= window) return [{ start: 0, size: length }];
  const steps = Math.ceil((length - window) / (window * (1 - TILE_OVERLAP)));
  return indices(steps + 1).map((step) => ({
    start: Math.round((step * (length - window)) / steps),
    size: window,
  }));
}

/** Squares of `tile`, overlapping by a quarter, that cover `size` row by row; a side shorter than `tile` gets one window its own length. */
export function planTiles(size: Size, tile: number): Rect[] {
  return spansAlong(size.height, tile).flatMap((row) =>
    spansAlong(size.width, tile).map((column) => ({
      x: column.start,
      y: row.start,
      width: column.size,
      height: row.size,
    })),
  );
}

/** What the model reads, in order: the whole photo, then, when `thorough`, its tiles at the model's own `tile` size, 1:1. */
export function detectionRegions(
  size: Size,
  settings: { readonly detail: DetectionDetail; readonly tile: number },
): Rect[] {
  const whole = { x: 0, y: 0, ...size };
  if (settings.detail === 'fast') return [whole];
  return [whole, ...planTiles(size, settings.tile)];
}
