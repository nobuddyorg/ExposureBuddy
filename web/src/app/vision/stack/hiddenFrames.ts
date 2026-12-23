import type { GrayImage, Size } from '../types';

const RGB = 3;
const HIDDEN_FROM = 128;

/**
 * For row `y` of frames of `size`, a function that sets `flags[frame]` to 1 where that frame's mask (any size, laid over the
 * frame; 128 and up hides) hides column `x`, and 0 elsewhere, and returns whether any frame shows the pixel.
 */
export function hiddenFlagsOfRow(
  hidden: readonly GrayImage[],
  size: Size,
  y: number,
): (x: number, flags: Uint8Array) => boolean {
  // A pixel centre lies below the far edge, so no clamp is needed.
  const rowStarts = hidden.map(
    (mask) => Math.floor(((y + 0.5) / size.height) * mask.height) * mask.width,
  );
  return (x, flags) => {
    const across = (x + 0.5) / size.width;
    let shown = false;
    for (let frame = 0; frame < hidden.length; frame += 1) {
      const mask = hidden[frame];
      const column = Math.floor(across * mask.width);
      const hides = mask.data[rowStarts[frame] + column] >= HIDDEN_FROM;
      flags[frame] = hides ? 1 : 0;
      shown ||= !hides;
    }
    return shown;
  };
}

/** Every frame's colour at column `x` of `rows` (RGB rows, one per frame) into `colors`, frame after frame; returns `colors`. */
export function pixelColors(
  rows: readonly Uint8ClampedArray[],
  x: number,
  colors: Uint8Array,
): Uint8Array {
  const source = x * RGB;
  for (let frame = 0; frame < rows.length; frame += 1) {
    const row = rows[frame];
    const target = frame * RGB;
    colors[target] = row[source];
    colors[target + 1] = row[source + 1];
    colors[target + 2] = row[source + 2];
  }
  return colors;
}
