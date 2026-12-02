import { indices } from '../indices';
import type { GrayImage, Size } from '../types';

const INSIDE = 255;

/** A mask that is 255 on every run of `runs` (pairs of a row-major pixel offset and a length) and 0 elsewhere; throws on a run outside `size`. */
export function maskFromRuns(runs: readonly number[], size: Size): GrayImage {
  if (runs.length % 2 !== 0)
    throw new RangeError(`${runs.length} numbers do not make pairs of runs.`);
  const data = new Uint8Array(size.width * size.height);
  for (const at of indices(runs.length, 2)) {
    const start = runs[at];
    const length = runs[at + 1];
    const valid =
      Number.isInteger(start) &&
      Number.isInteger(length) &&
      start >= 0 &&
      length > 0 &&
      start + length <= data.length;
    if (!valid)
      throw new RangeError(
        `The run of ${length} from ${start} is not inside a ${size.width} × ${size.height} image.`,
      );
    data.fill(INSIDE, start, start + length);
  }
  return { ...size, data };
}
