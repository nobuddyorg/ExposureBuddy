import { indices } from '../indices';
import type { GrayImage } from '../types';

/** The mask below answers pure noise of one level with a standard deviation of 6, and the median size of a normal value is 0.6745 of its own. */
const LEVELS_PER_RESPONSE = 1 / (6 * 0.6745);
/** Every response is smaller than this: the mask's positive and its negative weights add up to 8 each, and no clipped centre is measured. */
const RESPONSES = 8 * 255;

/**
 * Immerkær's estimate of the sensor noise in grey levels, from the median response of his mask instead of the mean: edges and
 * texture count only where they fill most of the picture. A clipped pixel has lost its noise and is left out; 0 when all have.
 */
export function noiseLevel(image: GrayImage): number {
  const { width, height, data } = image;
  const counts = new Uint32Array(RESPONSES);
  let measured = 0;
  const columns = indices(width - 2);
  for (const y of indices(height - 2)) {
    const top = y * width;
    const middle = top + width;
    const bottom = middle + width;
    for (const x of columns) {
      const centre = data[middle + x + 1];
      if (centre === 0 || centre === 255) continue;
      const response =
        data[top + x] -
        2 * data[top + x + 1] +
        data[top + x + 2] -
        2 * data[middle + x] +
        4 * centre -
        2 * data[middle + x + 2] +
        data[bottom + x] -
        2 * data[bottom + x + 1] +
        data[bottom + x + 2];
      counts[Math.abs(response)] += 1;
      measured += 1;
    }
  }
  let median = 0;
  for (let within = counts[0]; within < measured / 2; within += counts[median])
    median += 1;
  return median * LEVELS_PER_RESPONSE;
}

/** Below this noise level the features are found on the photo as it is: smoothing would only cost accuracy. */
export const CLEAN_NOISE = 3;
/** From this noise level on, the heaviest smoothing: a night burst, where unsmoothed corners are mostly noise. */
export const NOISY_NOISE = 10;

/** How far to box-blur a grey copy before looking for features in it, from its noise level: 0, 1 or 2 pixels. */
export function denoiseRadius(noise: number): number {
  if (noise < CLEAN_NOISE) return 0;
  return noise < NOISY_NOISE ? 1 : 2;
}
