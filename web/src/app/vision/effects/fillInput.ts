import { indices } from '../indices';
import type { GrayImage, Rect, RgbaImage } from '../types';

const HALF = 128;
const RGBA = 4;
const CHANNELS = [0, 1, 2];
const LEVELS = 255;

/** The inpainting model's two inputs for one crop, `side`² each: planar RGB in 0–1 with the hole black, and the mask, 1 on the hole. */
export interface FillInput {
  readonly image: Float32Array;
  readonly mask: Float32Array;
}

/** For each of `side` model samples along an axis, the source pixels it covers: sample t spans [⌊t·L/S⌋, ⌈(t+1)·L/S⌉) of the crop. */
function footprints(start: number, length: number, side: number): number[][] {
  return indices(side).map((sample) => {
    const first = Math.floor((sample * length) / side);
    const end = Math.ceil(((sample + 1) * length) / side);
    return indices(end - first).map((offset) => start + first + offset);
  });
}

/**
 * `crop` of `image` read at `side`² for the model: each sample is the mean of the pixels it covers, and it is on the hole when any
 * of them is still to fill (`pending` ≥ 128), so no colour from under the hole reaches the model; there its colour is 0.
 */
export function fillInput(
  image: RgbaImage,
  pending: GrayImage,
  crop: Rect,
  side: number,
): FillInput {
  const plane = side * side;
  const colors = new Float32Array(CHANNELS.length * plane);
  const mask = new Float32Array(plane);
  const columns = footprints(crop.x, crop.width, side);
  const sums = new Float64Array(CHANNELS.length);
  footprints(crop.y, crop.height, side).forEach((rows, y) => {
    columns.forEach((xs, x) => {
      const target = y * side + x;
      const pixels = rows.flatMap((row) =>
        xs.map((column) => row * image.width + column),
      );
      if (pixels.some((pixel) => pending.data[pixel] >= HALF)) {
        mask[target] = 1;
        return;
      }
      sums.fill(0);
      for (const pixel of pixels)
        for (const channel of CHANNELS)
          sums[channel] += image.data[pixel * RGBA + channel];
      for (const channel of CHANNELS)
        colors[channel * plane + target] =
          sums[channel] / pixels.length / LEVELS;
    });
  });
  return { image: colors, mask };
}
