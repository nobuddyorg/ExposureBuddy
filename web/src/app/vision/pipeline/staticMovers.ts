import { selectMedian } from '../stack/stack';
import { indices } from '../indices';
import { areasOf } from './areas';
import type { GrayImage, RgbaImage, RowSpans, Size } from '../types';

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

/** `frame` with `reference` where the photo does not reach (outside `spans`): left black there, the picture's edge would seem to move. */
export function completedFrom(
  reference: RgbaImage,
  frame: RgbaImage,
  spans: RowSpans,
): RgbaImage {
  const { width, height } = frame;
  const data = new Uint8ClampedArray(reference.data);
  for (const [y, start] of spans.start.entries()) {
    const row = y * width * RGBA;
    const [from, to] = [row + start * RGBA, row + spans.end[y] * RGBA];
    data.set(frame.data.subarray(from, to), from);
  }
  return { width, height, data };
}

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
  for (let pixel = 0; pixel < size.width * size.height; pixel += 1) {
    for (let at = pixel * RGBA; at < pixel * RGBA + CHANNELS; at += 1) {
      for (let index = 0; index < frames.length; index += 1)
        samples[index] = frames[index].data[at];
      data[at] = selectMedian(samples, frames.length);
    }
  }
  return { ...size, data };
}

/** The scene is read behind the detections only where at least this share of the frames shows it: one odd frame is no scene. */
const MIN_SCENE_SHARE = 0.25;

/**
 * 1 per pixel where an aligned photo does not show the scene: `detections`, each a list of pixel indices, cover it there, or the
 * photo does not reach it (`spans`) and holds black.
 */
export function sceneHiddenIn(
  spans: RowSpans,
  detections: readonly Uint32Array[],
  { width, height }: Size,
): Uint8Array {
  const hidden = new Uint8Array(width * height).fill(1);
  for (const [y, start] of spans.start.entries())
    hidden.fill(0, y * width + start, y * width + spans.end[y]);
  for (const pixels of detections)
    for (const pixel of pixels) hidden[pixel] = 1;
  return hidden;
}

/**
 * `median` with the detections taken out of it: where some frames do not show the scene (`hidden`, `sceneHiddenIn` per frame), the
 * median of the other frames, so a mover is not measured against itself. Where fewer than `MIN_SCENE_SHARE` of the frames are left
 * it stays as it is, and a statue found in every frame is still compared with itself.
 */
export function sceneMedian(
  frames: readonly RgbaImage[],
  burst: {
    readonly median: RgbaImage;
    readonly hidden: readonly Uint8Array[];
  },
): RgbaImage {
  const { median, hidden } = burst;
  const data = median.data.slice();
  const samples = new Uint8Array(frames.length);
  for (const pixel of indices(median.width * median.height)) {
    const visible = frames.filter((_, index) => hidden[index][pixel] === 0);
    if (visible.length < frames.length * MIN_SCENE_SHARE) continue;
    for (let at = pixel * RGBA; at < pixel * RGBA + CHANNELS; at += 1) {
      visible.forEach((frame, index) => {
        samples[index] = frame.data[at];
      });
      data[at] = selectMedian(samples, visible.length);
    }
  }
  return { ...median, data };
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
