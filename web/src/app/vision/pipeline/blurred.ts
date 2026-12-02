/** A frame whose sharpness is below this share of the burst's median is taken to be blurred; from synthetic bursts, not yet real ones. */
export const BLURRED_SHARPNESS_RATIO = 0.7;

/** A frame that finds less than this share of the burst's median agreement with the reference's squares is not aligned. */
export const MISALIGNED_AGREEMENT_RATIO = 0.7;

/** The lower median of `values`: of an even count, the smaller middle one. */
function lowerMedian(values: Iterable<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * The frames in `agreementByFrame` (burst index → share of the reference's squares found again) that line up far worse than the rest
 * of the burst; at least half the frames stay, as with the blur.
 */
export function misalignedFrames(
  agreementByFrame: ReadonlyMap<number, number>,
): number[] {
  const threshold =
    MISALIGNED_AGREEMENT_RATIO * lowerMedian(agreementByFrame.values());
  return [...agreementByFrame]
    .filter(([, agreement]) => agreement < threshold)
    .map(([index]) => index);
}

/**
 * The frames in `sharpnessByFrame` (burst index → sharpness) blurred well past the rest of the burst, never `reference`.
 * Only frames below the lower median qualify, so at least half the frames stay: two of two, two of three.
 */
export function blurredFrames(
  sharpnessByFrame: ReadonlyMap<number, number>,
  reference: number,
): number[] {
  const threshold =
    BLURRED_SHARPNESS_RATIO * lowerMedian(sharpnessByFrame.values());
  return [...sharpnessByFrame]
    .filter(([index, value]) => index !== reference && value < threshold)
    .map(([index]) => index);
}
