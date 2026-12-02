import { indices } from '../indices';
import { selectMedian } from '../stack/stack';
import { areasOf } from './areas';
import type { GrayImage, RgbaImage } from '../types';

const CHANNELS = 3;
const RGBA = 4;
const OPAQUE = 255;

/**
 * A detection whose pixels change less than this between the frames, on average (levels 0–255), stands still unless its own frame
 * shows it moving (movingInstances.ts); measured on a crowded square: statues 9.5, people 29 and up.
 */
export const STATIC_LEVEL = 18;

/**
 * A still area whose pixels change less than this is a statue or a relief (never blurred, however the people who stand about are treated);
 * measured on the 14-frame series of a Gothic facade: its statues 5.9 to 12.1, walking people 33 and up.
 */
export const STATUE_LEVEL = 14;

/** Areas of fewer pixels than this are not judged: their average says too little. */
export const MIN_JUDGED_AREA = 200;

/** Per pixel and channel, the median of the frames (the lower middle and the one above it averaged for an even count); opaque. */
export function medianFrame(frames: readonly RgbaImage[]): RgbaImage {
  const [first] = frames;
  const size = first
    ? { width: first.width, height: first.height }
    : { width: 0, height: 0 };
  const data = new Uint8ClampedArray(size.width * size.height * RGBA).fill(
    OPAQUE,
  );
  const samples = new Uint8Array(frames.length);
  for (const pixel of indices(size.width * size.height)) {
    for (const channel of indices(CHANNELS)) {
      const at = pixel * RGBA + channel;
      frames.forEach((frame, index) => {
        samples[index] = frame.data[at];
      });
      data[at] = selectMedian(samples, frames.length);
    }
  }
  return { ...size, data };
}

/** Per pixel, the mean over the colour channels of how far `frame` is from `median` (levels 0–255). */
export function frameDeviation(
  frame: RgbaImage,
  median: RgbaImage,
): Float32Array {
  const deviation = new Float32Array(frame.width * frame.height);
  addDeviation(deviation, { frame, median, weight: 1 });
  return deviation;
}

/** Per pixel, the mean over the frames of `frameDeviation` from their `median` (`medianFrame`). */
export function temporalDeviation(
  frames: readonly RgbaImage[],
  median: RgbaImage,
): Float32Array {
  const deviation = new Float32Array(median.width * median.height);
  for (const frame of frames)
    addDeviation(deviation, { frame, median, weight: 1 / frames.length });
  return deviation;
}

// The channels written out, one pass: this runs over every pixel of every frame of a burst.
function addDeviation(
  sum: Float32Array,
  term: {
    readonly frame: RgbaImage;
    readonly median: RgbaImage;
    readonly weight: number;
  },
): void {
  const { frame, median } = term;
  const scale = term.weight / CHANNELS;
  sum.forEach((value, pixel) => {
    const at = pixel * RGBA;
    sum[pixel] =
      value +
      (Math.abs(frame.data[at] - median.data[at]) +
        Math.abs(frame.data[at + 1] - median.data[at + 1]) +
        Math.abs(frame.data[at + 2] - median.data[at + 2])) *
        scale;
  });
}

/** The areas of `mask` that stand about like people do: judged, still, but with a little more life in them than a statue has. */
export function standingAreas(
  mask: GrayImage,
  deviation: Float32Array,
): GrayImage {
  const data = new Uint8Array(mask.data.length);
  for (const area of areasOf(mask)) {
    if (area.length < MIN_JUDGED_AREA) continue;
    const mean =
      area.reduce((sum, pixel) => sum + deviation[pixel], 0) / area.length;
    if (mean < STATUE_LEVEL || mean >= STATIC_LEVEL) continue;
    for (const pixel of area) data[pixel] = mask.data[pixel];
  }
  return { width: mask.width, height: mask.height, data };
}
