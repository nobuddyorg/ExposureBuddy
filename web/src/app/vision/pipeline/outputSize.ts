import { fitWithin } from '../image/fitWithin';
import type { Size } from '../types';
import {
  DEFAULT_BUDGET_BYTES,
  MAX_WORKING_PIXELS,
  MIN_LONG_EDGE,
  estimateOutput,
  qualityLongEdge,
  type OutputQuality,
} from './budget';
import { previewPeakBytes } from './preview';

/** The output sizes from the largest down: a default is the first of them the device holds. */
export const QUALITIES_LARGEST_FIRST: readonly OutputQuality[] = [
  'original',
  'high',
  'standard',
  'low',
];

/** A phone's usual photo, 12 MP in 4:3: the stand-in for the picked photo while its own size is still being read. */
export const TYPICAL_PHOTO: Size = { width: 4032, height: 3024 };

/**
 * The single-photo mode's peak per output pixel: the photo (4), the mask (1), the plate (4) and the people layer (16) it keeps,
 * plus, while smoke renders, three more float layers (48) and the RGBA answer (4); 77, rounded up.
 */
export const SINGLE_BYTES_PER_PIXEL = 80;

/** The largest size `holds` accepts, or the smallest when it accepts none. */
function largestHeld(
  holds: (quality: OutputQuality) => boolean,
): OutputQuality {
  return QUALITIES_LARGEST_FIRST.find(holds) ?? 'low';
}

/** A burst's default size: the largest that comes out as large as chosen and in one pass over the photos. */
export function defaultBurstQuality(input: {
  readonly source: Size;
  readonly frameCount: number;
  readonly budgetBytes: number;
  readonly requestedWorkers: number;
}): OutputQuality {
  return largestHeld((quality) => {
    const estimate = estimateOutput({ ...input, quality });
    return estimate.passes === 1 && !estimate.limited;
  });
}

/** What one photo comes out as: its size as the worker decodes it, and whether memory made it smaller than the size chosen. */
export interface SingleOutput extends Size {
  readonly longEdge: number;
  readonly limited: boolean;
}

/**
 * One photo at `quality`: fitted to the long edge as the worker decodes it, never upscaled, at most MAX_WORKING_PIXELS, and as
 * large as SINGLE_BYTES_PER_PIXEL lets the budget hold once the preview's share is set aside. The budget alone never takes the
 * long edge below MIN_LONG_EDGE.
 */
export function singleOutput(input: {
  readonly source: Size;
  readonly budgetBytes: number;
  readonly quality: OutputQuality;
}): SingleOutput {
  const { source, budgetBytes, quality } = input;
  const sourceLongEdge = Math.max(source.width, source.height);
  const pixelLimit = Math.sqrt(
    MAX_WORKING_PIXELS / (source.width * source.height),
  );
  const wanted = Math.floor(
    Math.min(
      qualityLongEdge(quality),
      sourceLongEdge * Math.min(1, pixelLimit),
    ),
  );
  const floor = Math.min(wanted, MIN_LONG_EDGE);
  const affordable = Math.min(
    MAX_WORKING_PIXELS,
    (budgetBytes - previewPeakBytes(source)) / SINGLE_BYTES_PER_PIXEL,
  );
  const fits = (longEdge: number) => {
    const size = fitWithin(source, longEdge);
    return size.width * size.height <= affordable;
  };
  let longEdge = wanted;
  while (longEdge > floor && !fits(longEdge)) longEdge -= 1;
  const { width, height } = fitWithin(source, longEdge);
  // Rounding the short edge may take one pixel off the long one to stay under the pixel cap; memory takes more.
  return { width, height, longEdge, limited: longEdge < wanted - 1 };
}

/** A single photo's default size: the largest the budget holds as large as chosen. */
export function defaultSingleQuality(input: {
  readonly source: Size;
  readonly budgetBytes: number;
}): OutputQuality {
  return largestHeld((quality) => !singleOutput({ ...input, quality }).limited);
}

/** The long edge people are looked for at: the standard size, or the small one below the default budget, never above the output. */
export function detectionLongEdge(
  budgetBytes: number,
  outputLongEdge: number,
): number {
  const own = qualityLongEdge(
    budgetBytes >= DEFAULT_BUDGET_BYTES ? 'standard' : 'low',
  );
  return Math.min(own, outputLongEdge);
}
