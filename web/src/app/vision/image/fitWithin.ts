import type { Size } from '../types';

/** Returns the largest size with `size`'s aspect whose long edge is at most `maxLongEdge`; never upscales, so `scale` ≤ 1. */
export function fitWithin(
  size: Size,
  maxLongEdge: number,
): Size & { scale: number } {
  const longEdge = Math.max(size.width, size.height);
  const scale = Math.min(1, maxLongEdge / longEdge);
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
    scale,
  };
}
