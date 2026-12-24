import { distanceAtRank, medianOfSorted } from './sortBytes';

const MAD_TO_SIGMA = 1.4826;
const CLIP_SIGMAS = 3;
const MIN_CLIP_LEVELS = 8;
const MODE_WINDOW_LEVELS = 32;

/** Order of the estimates `robustBackgrounds` writes: the modes after `median`. */
export const ROBUST_MODE_COUNT = 3;

/**
 * Writes, for the ascending `values[0, count)`, into `estimates` the trimmed mean (middle half), the clipped mean
 * (samples within 3 MAD-sigmas of `median`, at least 8 levels) and the densest 32-level window's median.
 */
export function robustBackgrounds(
  input: {
    /** Sorted by the caller; out of order, every estimate is wrong. */
    readonly values: Uint8Array;
    readonly count: number;
    readonly median: number;
  },
  estimates: Uint8Array,
): void {
  const { values, count, median } = input;
  estimates[0] = trimmedMean(values, count);
  estimates[1] = clippedMean(values, count, median);
  estimates[2] = densestWindowMedian(values, count);
}

function trimmedMean(sorted: Uint8Array, count: number): number {
  const trim = count >> 2;
  let sum = 0;
  for (let index = trim; index < count - trim; index += 1) sum += sorted[index];
  return Math.round(sum / (count - 2 * trim));
}

function clippedMean(
  sorted: Uint8Array,
  count: number,
  median: number,
): number {
  const mad = distanceAtRank(sorted, count, {
    center: median,
    rank: count >> 1,
  });
  const limit = Math.max(MIN_CLIP_LEVELS, CLIP_SIGMAS * MAD_TO_SIGMA * mad);
  let sum = 0;
  let kept = 0;
  for (let index = 0; index < count; index += 1) {
    if (Math.abs(sorted[index] - median) > limit) continue;
    sum += sorted[index];
    kept += 1;
  }
  return Math.round(sum / kept);
}

// Two-pointer sweep over the sorted values; a tie keeps the darker window.
function densestWindowMedian(sorted: Uint8Array, count: number): number {
  let bestStart = 0;
  let bestEnd = 0;
  let start = 0;
  for (let end = 0; end < count; end += 1) {
    while (sorted[end] - sorted[start] > MODE_WINDOW_LEVELS) start += 1;
    if (end - start > bestEnd - bestStart) {
      bestStart = start;
      bestEnd = end;
    }
  }
  // The middle, not the mean: a near outlier inside the window must not pull the answer.
  return medianOfSorted(sorted, bestStart, bestEnd + 1);
}
