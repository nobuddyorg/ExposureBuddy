import { indices } from '../indices';
import type { GrayImage } from '../types';

/** Grows every set area by `radius` pixels (a square structuring element), as two separable maximum passes. */
export function dilateMask(mask: GrayImage, radius: number): GrayImage {
  const { width, height } = mask;
  const grown = Uint8Array.from(mask.data);
  const alongRow = lineMaximum(width, radius);
  for (const y of indices(height)) alongRow(grown, y * width, 1);
  const alongColumn = lineMaximum(height, radius);
  for (const x of indices(width)) alongColumn(grown, x, width);
  return { width, height, data: grown };
}

/**
 * Replaces every value of the `length` ones at `start`, `start + step`, … by the largest within `radius` of it, at a cost that does
 * not grow with the radius (van Herk): a window as long as a block spans the end of one block and the start of the next.
 */
function lineMaximum(
  length: number,
  radius: number,
): (data: Uint8Array, start: number, step: number) => void {
  const block = 2 * radius + 1;
  const padded = new Uint8Array(length + 2 * radius);
  const fromBlockStart = new Uint8Array(padded.length);
  const toBlockEnd = new Uint8Array(padded.length + 1);
  return (data, start, step) => {
    for (let at = 0; at < length; at += 1)
      padded[at + radius] = data[start + at * step];
    for (let at = 0; at < padded.length; at += 1)
      fromBlockStart[at] =
        at % block === 0
          ? padded[at]
          : Math.max(fromBlockStart[at - 1], padded[at]);
    for (let at = padded.length - 1; at >= 0; at -= 1)
      toBlockEnd[at] =
        at % block === block - 1
          ? padded[at]
          : Math.max(toBlockEnd[at + 1], padded[at]);
    for (let at = 0; at < length; at += 1)
      data[start + at * step] = Math.max(
        toBlockEnd[at],
        fromBlockStart[at + 2 * radius],
      );
  };
}
