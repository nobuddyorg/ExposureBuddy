import { indices } from '../indices';
import type { GrayImage, Point, Rect } from '../types';
import {
  gridTaps,
  stretchedBounds,
  stretchRows,
  type GridTaps,
} from './bilinear';
import type { InstanceMask } from './instanceMask';
import { markedArea } from './instances';
import { maskBounds } from './mask';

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
  /** A query whose mask covers less than `share` of the region the pass read is kept from `minimumProbability` here instead. */
  readonly small: {
    readonly share: number;
    readonly minimumProbability: number;
  };
  /** Where given, a query whose mask covers at least `share` of the region is kept from the higher `minimumProbability` here. */
  readonly large?: {
    readonly share: number;
    readonly minimumProbability: number;
  };
}

const probability = (logit: number) => 1 / (1 + Math.exp(-logit));

/** Per query, the probability that it shows one of `classes`: the largest of theirs. */
function queryScores(
  outputs: SegmentationOutputs,
  classes: readonly number[],
): number[] {
  const queries = outputs.masks.length / outputs.maskSide ** 2;
  const slots = outputs.labels.length / queries;
  return indices(queries).map((query) =>
    Math.max(
      ...classes.map((slot) =>
        probability(outputs.labels[query * slots + slot]),
      ),
    ),
  );
}

/** The queries the model is surer than the lowest of `choice`'s bars show one of `classes`, in query order. */
export function foundQueries(
  outputs: SegmentationOutputs,
  choice: InstanceChoice,
): number[] {
  const bar = Math.min(
    choice.minimumProbability,
    choice.small.minimumProbability,
  );
  return queryScores(outputs, choice.classes).flatMap((score, query) =>
    score > bar ? [query] : [],
  );
}

/** Whether `choice` keeps a query the model gives `score`, whose mask covers `share` of the region its pass read. */
export function isSureEnough(
  choice: InstanceChoice,
  found: { readonly score: number; readonly share: number },
): boolean {
  return found.score > barFor(choice, found.share);
}

/** The probability `choice` asks of a mask that covers `share` of its region. */
function barFor(choice: InstanceChoice, share: number): number {
  const { small, large } = choice;
  if (share < small.share) return small.minimumProbability;
  if (large && share >= large.share) return large.minimumProbability;
  return choice.minimumProbability;
}

/** `mask` cut to `bounds`, placed at `offset` plus the bounds in the photo. */
function cutOut(
  mask: GrayImage,
  bounds: Rect,
  offset: Point,
): Omit<InstanceMask, 'score'> {
  const data = new Uint8Array(bounds.width * bounds.height);
  for (const y of indices(bounds.height)) {
    const start = (bounds.y + y) * mask.width + bounds.x;
    data.set(mask.data.subarray(start, start + bounds.width), y * bounds.width);
  }
  return {
    bounds: { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y },
    data,
  };
}

/** The smallest rectangle of a `side`² grid that holds every logit above 0; null when there is none. */
export function positiveBounds(
  logits: Float32Array,
  side: number,
): Rect | null {
  const data = Uint8Array.from(logits, (logit) => (logit > 0 ? INSIDE : 0));
  return maskBounds({ width: side, height: side, data }, 0);
}

/** Marks where `logits`, a `side`² grid stretched by `taps`, are positive, in the `part` of the result that can be; null when none is. */
function markPositive(
  logits: Float32Array,
  taps: GridTaps,
  side: number,
): { readonly part: Rect; readonly mask: GrayImage } | null {
  const bounds = positiveBounds(logits, side);
  if (!bounds) return null;
  // A pixel is no larger than the largest of the four logits it lies between, so only those next to a positive one can be marked.
  const part = stretchedBounds(bounds, taps);
  const { width, height } = part;
  const data = new Uint8Array(width * height);
  const places = indices(width);
  stretchRows(
    {
      data: logits,
      start: 0,
      stride: side,
      step: 1,
      rows: taps.rows.slice(part.y, part.y + height),
      columns: taps.columns.slice(part.x, part.x + width),
    },
    (row, y) => {
      for (const x of places) if (row[x] > 0) data[y * width + x] = INSIDE;
    },
  );
  return { part, mask: { width, height, data } };
}

/**
 * Every instance `settings` keeps (`isSureEnough`), with its score, marked where its mask logit stretched onto `region` is
 * positive; one with no such pixel is left out.
 */
export function findInstances(
  outputs: SegmentationOutputs,
  settings: InstanceChoice & { readonly region: Rect },
): InstanceMask[] {
  const { region } = settings;
  const { masks, maskSide } = outputs;
  const taps = gridTaps({ width: maskSide, height: maskSide }, region);
  const scores = queryScores(outputs, settings.classes);
  return foundQueries(outputs, settings).flatMap((query) => {
    const start = query * maskSide * maskSide;
    const logits = masks.subarray(start, start + maskSide * maskSide);
    const marked = markPositive(logits, taps, maskSide);
    const bounds = marked && maskBounds(marked.mask, 0);
    if (!bounds) return [];
    const score = scores[query];
    const share = markedArea(marked.mask) / (region.width * region.height);
    if (!isSureEnough(settings, { score, share })) return [];
    const offset = {
      x: region.x + marked.part.x,
      y: region.y + marked.part.y,
    };
    return [{ ...cutOut(marked.mask, bounds, offset), score }];
  });
}
