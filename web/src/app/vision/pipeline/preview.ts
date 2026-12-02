import { fitWithin } from '../image/fitWithin';
import type { Size } from '../types';

/** The preview's long edge follows the window, within these bounds: sharp enough to judge a slider by, small enough to answer at once. */
export const MIN_PREVIEW_LONG_EDGE = 480;
export const MAX_PREVIEW_LONG_EDGE = 960;

/** A preview is worth a second worker only when its long edge is at most this share of the output's: about half the pixels. */
const MAX_PREVIEW_EDGE_SHARE = 0.7;

/** Outline widths whose scene the preview worker keeps, so going back to one does not build it again. */
export const PREVIEW_SCENES = 3;

/**
 * The preview worker's peak per preview pixel: the photo (4) and the mask (1), PREVIEW_SCENES scenes of a plate and a people
 * layer (20 each), and while smoke renders three more float layers and the answer (52), rounded up to 56; building a scene peaks lower.
 */
export const PREVIEW_BYTES_PER_PIXEL = 5 + PREVIEW_SCENES * 20 + 56;

/** The long edge a preview renders at while a slider moves: the window's shorter side, about as wide as the picture shows, within the bounds above. */
export function previewLongEdge(windowShortEdge: number): number {
  return Math.round(
    Math.min(
      MAX_PREVIEW_LONG_EDGE,
      Math.max(MIN_PREVIEW_LONG_EDGE, windowShortEdge),
    ),
  );
}

/** Whether a preview at `previewEdge` saves enough over rendering the output at `outputEdge` to be worth its worker. */
export function wantsPreview(previewEdge: number, outputEdge: number): boolean {
  return previewEdge <= outputEdge * MAX_PREVIEW_EDGE_SHARE;
}

/** What the preview of a `source`-shaped photo holds at most, in bytes: at the largest preview, whatever the window. */
export function previewPeakBytes(source: Size): number {
  const { width, height } = fitWithin(source, MAX_PREVIEW_LONG_EDGE);
  return width * height * PREVIEW_BYTES_PER_PIXEL;
}
