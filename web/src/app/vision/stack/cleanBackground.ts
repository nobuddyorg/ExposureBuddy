const RGB = 3;
const CHANNELS = [0, 1, 2] as const;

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
  const { scratch, color } = work;
  if (!hidden.subarray(0, count).includes(0))
    throw new RangeError('Every frame hides this pixel.');
  for (const channel of CHANNELS)
    color[channel] = visibleMedian(samples, { channel, scratch });
  let chosen = 0;
  let nearest = Infinity;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    const distance = distanceTo(colors, frame * RGB, color);
    if (distance < nearest) {
      nearest = distance;
      chosen = frame;
    }
  }
  const seed = colors.subarray(chosen * RGB, chosen * RGB + RGB);
  const sums = [0, 0, 0];
  let agreeing = 0;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    if (distanceTo(colors, frame * RGB, seed) > AGREEMENT_LEVELS) continue;
    agreeing += 1;
    for (const channel of CHANNELS)
      sums[channel] += colors[frame * RGB + channel];
  }
  for (const channel of CHANNELS)
    color[channel] = Math.round(sums[channel] / agreeing);
}

/** The median of one channel over the visible frames, rounded like selectMedian. */
function visibleMedian(
  samples: PixelSamples,
  at: { readonly channel: number; readonly scratch: Uint8Array },
): number {
  const { colors, hidden, count } = samples;
  let visible = 0;
  for (let frame = 0; frame < count; frame += 1) {
    if (hidden[frame] !== 0) continue;
    at.scratch[visible] = colors[frame * RGB + at.channel];
    visible += 1;
  }
  const sorted = at.scratch.subarray(0, visible).sort();
  return Math.round((sorted[(visible - 1) >> 1] + sorted[visible >> 1]) / 2);
}

function distanceTo(
  colors: Uint8Array,
  start: number,
  target: ArrayLike<number>,
): number {
  return (
    Math.abs(colors[start] - target[0]) +
    Math.abs(colors[start + 1] - target[1]) +
    Math.abs(colors[start + 2] - target[2])
  );
}
