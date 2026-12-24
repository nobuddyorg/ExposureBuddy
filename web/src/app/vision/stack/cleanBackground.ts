import { medianOfSorted, sortBytes } from './sortBytes';

const RGB = 3;

/**
 * Two colours agree when their channels differ by at most this many levels in all (L1 over red, green and blue): the same
 * surface seen through a burst's noise, not the ground beside the edge of a person the mask missed.
 */
export const AGREEMENT_LEVELS = 30;

/** One pixel of every frame, and which frames hide it behind a mover. */
export interface PixelSamples {
  /** Every frame's colour at the pixel, red, green and blue after one another, in frame order. */
  readonly colors: Uint8Array;
  /** 1 for the frames whose mask hides the pixel. */
  readonly hidden: Uint8Array;
  readonly count: number;
}

/** What `cleanPixel` works in and writes to; `scratch` holds at least `count` bytes. */
export interface CleanPixelWork {
  readonly scratch: Uint8Array;
  /** The colour found, red, green and blue. */
  readonly color: Uint8Array;
}

/**
 * The scene at one pixel over the frames no mover hides, decided by the three channels together: the visible frame whose colour
 * is nearest the per-channel median of the visible ones, averaged with every visible frame that agrees with it
 * (`AGREEMENT_LEVELS`), so the result is a colour the frames showed, never one channel from one frame and one from another.
 * At least one frame must show the pixel. Ties go to the earlier frame.
 */
export function cleanPixel(samples: PixelSamples, work: CleanPixelWork): void {
  const { colors, hidden, count } = samples;
  const { color } = work;
  color[0] = visibleMedian(samples, 0, work.scratch);
  color[1] = visibleMedian(samples, 1, work.scratch);
  color[2] = visibleMedian(samples, 2, work.scratch);
  let seed = -1;
  let nearest = Infinity;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    const distance = distanceTo(colors, frame * RGB, color, 0);
    if (distance < nearest) {
      nearest = distance;
      seed = frame * RGB;
    }
  }
  if (seed < 0) throw new RangeError('Every frame hides this pixel.');
  let red = 0;
  let green = 0;
  let blue = 0;
  let agreeing = 0;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    const start = frame * RGB;
    if (distanceTo(colors, start, colors, seed) > AGREEMENT_LEVELS) continue;
    agreeing += 1;
    red += colors[start];
    green += colors[start + 1];
    blue += colors[start + 2];
  }
  color[0] = Math.round(red / agreeing);
  color[1] = Math.round(green / agreeing);
  color[2] = Math.round(blue / agreeing);
}

/** The median of one channel over the visible frames, rounded. */
function visibleMedian(
  samples: PixelSamples,
  channel: number,
  scratch: Uint8Array,
): number {
  const { colors, hidden, count } = samples;
  let visible = 0;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    scratch[visible] = colors[frame * RGB + channel];
    visible += 1;
  }
  sortBytes(scratch, visible);
  return medianOfSorted(scratch, 0, visible);
}

/** The L1 distance between the colour at `start` of `colors` and the one at `at` of `target`. */
function distanceTo(
  colors: Uint8Array,
  start: number,
  target: Uint8Array,
  at: number,
): number {
  return (
    Math.abs(colors[start] - target[at]) +
    Math.abs(colors[start + 1] - target[at + 1]) +
    Math.abs(colors[start + 2] - target[at + 2])
  );
}
