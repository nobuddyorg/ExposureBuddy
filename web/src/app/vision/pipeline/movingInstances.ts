import type { FoundInstances } from '../effects/instanceMask';
import { placedPixels } from '../effects/warpMask';
import type { GrayImage, Homography, Size } from '../types';
import { MIN_JUDGED_AREA, STATIC_LEVEL } from './staticMovers';

const MARKED = 255;

/** Above this score the model's word counts on its own; at or below it, down to the search's floor, only motion confirms a detection. */
export const SURE_SCORE = 0.3;

/** The movers search keeps detections above this score, so motion can confirm those the model is unsure of. */
export const SEARCH_FLOOR = 0.1;

/** One detection laid onto the reference, measured against the burst. */
export interface JudgedInstance {
  readonly score: number;
  /** Its pixels on the reference. */
  readonly area: number;
  /** Mean distance of its own frame from the scene without detections over its pixels (`frameDeviation` from `sceneMedian`). */
  readonly motion: number;
  /** Mean of the burst's `temporalDeviation` over its pixels. */
  readonly change: number;
}

/**
 * Whether a detection is a mover: its own frame is as far from the scene as a mover's pixels are over the burst (`STATIC_LEVEL`), or
 * the model is sure of it and it is too small to judge or its pixels change between the frames as a crowd's do. A statue the model is
 * sure of does neither; an unsure detection needs to move. A lone walker changes a pixel in one frame of many, which only the first sees.
 */
export function isMover(instance: JudgedInstance): boolean {
  if (instance.motion >= STATIC_LEVEL) return true;
  if (instance.score <= SURE_SCORE) return false;
  return instance.area < MIN_JUDGED_AREA || instance.change >= STATIC_LEVEL;
}

/** The detections of one photo, sorted after their move onto the reference: movers, and still ones the model is sure of. */
export interface SortedInstances {
  readonly moving: GrayImage;
  readonly still: GrayImage;
}

// An instance laid wholly off the reference has no pixels: its means are NaN, and it marks nothing whatever it is judged.
const meanAt = (pixels: Uint32Array, values: Float32Array) =>
  pixels.reduce((sum, pixel) => sum + values[pixel], 0) / pixels.length;

function markAll(target: Uint8Array, pixels: Uint32Array): void {
  for (const pixel of pixels) target[pixel] = MARKED;
}

/** One detection laid onto the reference. */
export interface PlacedInstance {
  readonly score: number;
  /** Its pixels on the reference, as indices; compact, since every detection of the burst is held at once. */
  readonly pixels: Uint32Array;
}

/** Every detection of `found` (one photo, as searched) moved through `homography` onto the reference. */
export function placeInstances(
  found: FoundInstances,
  homography: Homography,
): PlacedInstance[] {
  return found.instances.map((instance) => ({
    score: instance.score,
    pixels: Uint32Array.from(placedPixels(instance, homography, found)),
  }));
}

/**
 * Judges every detection of one photo by `isMover` against `motion` (that photo's `frameDeviation`) and `change` (the burst's
 * `temporalDeviation`), and adds it to the movers or, when the model is sure of it, to the still ones; an unsure detection that does
 * not move is left out.
 */
export function sortInstances(
  placed: readonly PlacedInstance[],
  burst: {
    readonly size: Size;
    readonly motion: Float32Array;
    readonly change: Float32Array;
  },
): SortedInstances {
  const { width, height } = burst.size;
  const size = { width, height };
  const moving = new Uint8Array(size.width * size.height);
  const still = new Uint8Array(size.width * size.height);
  for (const { score, pixels } of placed) {
    const judged = {
      score,
      area: pixels.length,
      motion: meanAt(pixels, burst.motion),
      change: meanAt(pixels, burst.change),
    };
    if (isMover(judged)) markAll(moving, pixels);
    else if (score > SURE_SCORE) markAll(still, pixels);
  }
  return {
    moving: { ...size, data: moving },
    still: { ...size, data: still },
  };
}
