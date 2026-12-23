import { rowOf } from '../image/banded';
import { indices } from '../indices';
import type { AlignedFrame, BandedRgb, RowRange } from '../types';

/** What each of a frame's 256 levels becomes, a table per colour channel. */
export type ToneCurve = readonly [
  Uint8ClampedArray,
  Uint8ClampedArray,
  Uint8ClampedArray,
];

const RGB = 3;
const LEVELS = 256;
/** Levels are compared as means of blocks this many pixels wide and high: single pixels would stretch the contrast of a noisy frame. */
const BLOCK = 4;
/** The exposure ratio is read between these levels only: beyond them a phone's photo is crushed or clipped. */
const DARKEST_USABLE = 9;
const BRIGHTEST_USABLE = 249;
/** A block further than this from the reference once the ratio is applied shows something else, a mover or what it hides. */
const AGREEMENT_LEVELS = 40;
/** How many matching quantiles of the frame and the reference carry the curve. */
const QUANTILES = 16;
const MIN_GAIN = 0.5;
const MAX_GAIN = 2;

/** How often a frame level met a reference level at the same place: `frame level × 256 + reference level` → blocks. */
type LevelPairs = Uint32Array;

/** The factor the curve applies at one level of the frame. */
interface Knot {
  readonly level: number;
  readonly gain: number;
}

/**
 * The tone curve that brings `frame` to the exposure of `reference`, per channel over the pixels it covers: phones change their
 * tone curve from photo to photo, not only a factor. Things that moved do not count while they hide less than about half of the
 * scene (`agreeing`); a channel with nothing to compare is left as it is.
 */
export function estimateToneCurve(
  frame: AlignedFrame,
  reference: BandedRgb,
): ToneCurve {
  const [red, green, blue] = countPairs(frame, reference);
  return [curveOf(red), curveOf(green), curveOf(blue)];
}

/** Sends the RGB of every covered pixel of `frame` in `rows` (all by default) through `curve`, in place. */
export function applyToneCurve(
  frame: AlignedFrame,
  curve: ToneCurve,
  rows: RowRange = { start: 0, end: frame.image.height },
): void {
  const { start, end } = frame.spans;
  for (let y = rows.start; y < rows.end; y += 1) {
    const row = rowOf(frame.image, y);
    for (let offset = start[y] * RGB; offset < end[y] * RGB; offset += 1) {
      row[offset] = curve[offset % RGB][row[offset]];
    }
  }
}

/** The block means of both images over every whole block the frame covers, counted per channel. */
function countPairs(frame: AlignedFrame, reference: BandedRgb): LevelPairs[] {
  const pairs = Array.from(
    { length: RGB },
    () => new Uint32Array(LEVELS * LEVELS),
  );
  const { start, end } = frame.spans;
  for (const top of indices(reference.height - BLOCK + 1, BLOCK)) {
    const covered = Math.max(...start.subarray(top, top + BLOCK));
    const uncovered = Math.min(...end.subarray(top, top + BLOCK));
    const frameSums = columnSums(frame.image, top);
    const referenceSums = columnSums(reference, top);
    const first = Math.ceil(covered / BLOCK) * BLOCK;
    for (let left = first; left + BLOCK <= uncovered; left += BLOCK) {
      for (let channel = 0; channel < RGB; channel += 1) {
        const offset = left * RGB + channel;
        const level = blockMean(frameSums, offset);
        pairs[channel][level * LEVELS + blockMean(referenceSums, offset)] += 1;
      }
    }
  }
  return pairs;
}

/** Every sample of the row at `top` added to those below it in the same block. */
function columnSums(image: BandedRgb, top: number): Uint16Array {
  const sums = Uint16Array.from(rowOf(image, top));
  for (let y = top + 1; y < top + BLOCK; y += 1) {
    const row = rowOf(image, y);
    for (let offset = 0; offset < sums.length; offset += 1)
      sums[offset] += row[offset];
  }
  return sums;
}

/** The mean of one channel over the block whose first column sum lies at `offset`, as a whole level. */
function blockMean(sums: Uint16Array, offset: number): number {
  const sum =
    sums[offset] +
    sums[offset + RGB] +
    sums[offset + 2 * RGB] +
    sums[offset + 3 * RGB];
  return Math.round(sum / (BLOCK * BLOCK));
}

function curveOf(pairs: LevelPairs): Uint8ClampedArray {
  const knots = knotsOf(agreeing(pairs, medianRatio(pairs)));
  return Uint8ClampedArray.from({ length: LEVELS }, (_, level) =>
    Math.round(level * gainAt(knots, level)),
  );
}

/** The median of reference level over frame level, over the pairs neither crushed nor clipped; 1 without any. */
function medianRatio(pairs: LevelPairs): number {
  const ratios: { readonly ratio: number; readonly count: number }[] = [];
  let total = 0;
  for (let level = DARKEST_USABLE; level <= BRIGHTEST_USABLE; level += 1) {
    for (let wanted = DARKEST_USABLE; wanted <= BRIGHTEST_USABLE; wanted += 1) {
      const count = pairs[level * LEVELS + wanted];
      if (count === 0) continue;
      ratios.push({ ratio: wanted / level, count });
      total += count;
    }
  }
  ratios.sort((first, second) => first.ratio - second.ratio);
  let passed = 0;
  for (const { ratio, count } of ratios) {
    passed += count;
    if (passed > total / 2) return ratio;
  }
  return 1;
}

/** How often each level occurs in the frame and in the reference, over the pairs that agree once the frame is scaled by `ratio`. */
function agreeing(
  pairs: LevelPairs,
  ratio: number,
): { readonly frame: Uint32Array; readonly reference: Uint32Array } {
  const frame = new Uint32Array(LEVELS);
  const reference = new Uint32Array(LEVELS);
  pairs.forEach((count, pair) => {
    const level = Math.floor(pair / LEVELS);
    const wanted = pair % LEVELS;
    const scaled = Math.min(LEVELS - 1, level * ratio);
    if (Math.abs(scaled - wanted) > AGREEMENT_LEVELS) return;
    frame[level] += count;
    reference[wanted] += count;
  });
  return { frame, reference };
}

/** The gains at the frame's quantiles, each to the reference's level at the same quantile; a level that is several quantiles gets their mean. */
function knotsOf(levels: {
  readonly frame: Uint32Array;
  readonly reference: Uint32Array;
}): Knot[] {
  const total = levels.frame.reduce((sum, count) => sum + count, 0);
  if (total === 0) return [{ level: 0, gain: 1 }];
  const wantedAt = new Map<number, number[]>();
  for (const quantile of indices(QUANTILES)) {
    const rank = Math.floor(((quantile + 0.5) / QUANTILES) * total);
    const level = levelAt(levels.frame, rank);
    const wanted = levelAt(levels.reference, rank);
    wantedAt.set(level, [...(wantedAt.get(level) ?? []), wanted]);
  }
  return [...wantedAt].map(([level, wanted]) => {
    const mean = wanted.reduce((sum, value) => sum + value, 0) / wanted.length;
    return { level, gain: level === 0 ? 1 : clampGain(mean / level) };
  });
}

/** The level at `rank` (from 0) of the levels counted in `counts`, in ascending order. */
function levelAt(counts: Uint32Array, rank: number): number {
  let passed = 0;
  return counts.findIndex((count) => (passed += count) > rank);
}

function clampGain(ratio: number): number {
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, ratio));
}

/** The gain at `level`: straight lines between the knots, held beyond the outer ones. */
function gainAt(knots: readonly Knot[], level: number): number {
  const above = knots.findIndex((knot) => knot.level >= level);
  if (above === 0) return knots[0].gain;
  if (above === -1) return knots[knots.length - 1].gain;
  const [low, high] = [knots[above - 1], knots[above]];
  const share = (level - low.level) / (high.level - low.level);
  return low.gain + (high.gain - low.gain) * share;
}
