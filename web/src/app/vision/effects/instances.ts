import { indices } from '../indices';
import type { GrayImage, Rect } from '../types';
import { bilinearTaps, sampleBilinear } from './bilinear';

const INSIDE = 255;

/** One pass of an instance segmenter: per query, a logit for every class slot, and mask logits over a `maskSide`² grid. */
export interface SegmentationOutputs {
  /** `queries × class slots`, query by query. */
  readonly labels: Float32Array;
  /** `queries × maskSide²`, query by query, row by row. */
  readonly masks: Float32Array;
  readonly maskSide: number;
}

/** Which instances count, and how sure the model has to be that one is of a wanted class. */
export interface InstanceChoice {
  /** Class slots, as the model numbers them. */
  readonly classes: readonly number[];
  /** 0–1: a query is kept when the probability of one of `classes` is above it. */
  readonly minimumProbability: number;
}

const probability = (logit: number) => 1 / (1 + Math.exp(-logit));

/** The queries the model is surer than `minimumProbability` show one of `classes`, in query order. */
export function foundQueries(
  outputs: SegmentationOutputs,
  choice: InstanceChoice,
): number[] {
  const queries = outputs.masks.length / outputs.maskSide ** 2;
  const slots = outputs.labels.length / queries;
  return indices(queries).filter((query) =>
    choice.classes.some(
      (slot) =>
        probability(outputs.labels[query * slots + slot]) >
        choice.minimumProbability,
    ),
  );
}

/** Marks 255 where a found instance's mask logit, stretched onto `region`, is positive; overlapping passes merge as a union. */
export function paintInstances(
  into: GrayImage,
  outputs: SegmentationOutputs,
  settings: InstanceChoice & { readonly region: Rect },
): void {
  const { region } = settings;
  const side = outputs.maskSide;
  const rows = bilinearTaps(region.height, side);
  const columns = bilinearTaps(region.width, side);
  for (const query of foundQueries(outputs, settings)) {
    const start = query * side * side;
    const read = (y: number, x: number) => outputs.masks[start + y * side + x];
    for (const y of indices(region.height)) {
      const offset = (region.y + y) * into.width + region.x;
      for (const x of indices(region.width)) {
        if (sampleBilinear(read, rows[y], columns[x]) > 0)
          into.data[offset + x] = INSIDE;
      }
    }
  }
}
