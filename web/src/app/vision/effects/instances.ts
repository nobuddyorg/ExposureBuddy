import { indices } from '../indices';
import type { GrayImage, Rect } from '../types';
import { bilinearTaps, sampleBilinear } from './bilinear';
import {
  isOnInstance,
  type FoundInstances,
  type InstanceMask,
} from './instanceMask';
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
}

/** Two instances that share at least this share of the smaller one's pixels are one instance seen twice, as overlapping passes see it. */
export const SAME_INSTANCE_SHARE = 0.5;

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

/** The queries the model is surer than the lower of `choice`'s two bars show one of `classes`, in query order. */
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
  const bar =
    found.share < choice.small.share
      ? choice.small.minimumProbability
      : choice.minimumProbability;
  return found.score > bar;
}

/** `mask` cut to `bounds`, placed at `offset` plus the bounds in the photo. */
function cutOut(
  mask: GrayImage,
  bounds: Rect,
  offset: { readonly x: number; readonly y: number },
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

/**
 * Every instance `settings` keeps (`isSureEnough`), with its score, marked where its mask logit stretched onto `region` is
 * positive; one with no such pixel is left out.
 */
export function findInstances(
  outputs: SegmentationOutputs,
  settings: InstanceChoice & { readonly region: Rect },
): InstanceMask[] {
  const { region } = settings;
  const side = outputs.maskSide;
  const rows = bilinearTaps(region.height, side);
  const columns = bilinearTaps(region.width, side);
  const scores = queryScores(outputs, settings.classes);
  return foundQueries(outputs, settings).flatMap((query) => {
    const start = query * side * side;
    const read = (y: number, x: number) => outputs.masks[start + y * side + x];
    const marked = {
      width: region.width,
      height: region.height,
      data: new Uint8Array(region.width * region.height),
    };
    let area = 0;
    for (const y of indices(region.height)) {
      for (const x of indices(region.width)) {
        if (sampleBilinear(read, rows[y], columns[x]) > 0) {
          marked.data[y * region.width + x] = INSIDE;
          area += 1;
        }
      }
    }
    const score = scores[query];
    const share = area / marked.data.length;
    const bounds = maskBounds(marked, 0);
    return bounds && isSureEnough(settings, { score, share })
      ? [{ ...cutOut(marked, bounds, region), score }]
      : [];
  });
}

const areaOf = (instance: InstanceMask) =>
  instance.data.reduce((count, value) => count + (value > 0 ? 1 : 0), 0);

/** How many pixels are on both instances. */
function sharedArea(first: InstanceMask, second: InstanceMask): number {
  const { bounds } = first;
  let shared = 0;
  for (const y of indices(bounds.height)) {
    for (const x of indices(bounds.width)) {
      const point = { x: bounds.x + x, y: bounds.y + y };
      if (first.data[y * bounds.width + x] > 0 && isOnInstance(second, point))
        shared += 1;
    }
  }
  return shared;
}

/** Adds `instance` into `target`, which covers at least its bounds: the larger value per pixel. */
function addInto(
  target: Omit<InstanceMask, 'score'>,
  instance: Omit<InstanceMask, 'score'>,
): void {
  const { bounds } = instance;
  for (const row of indices(bounds.height)) {
    const into =
      (bounds.y + row - target.bounds.y) * target.bounds.width +
      bounds.x -
      target.bounds.x;
    for (const column of indices(bounds.width))
      target.data[into + column] = Math.max(
        target.data[into + column],
        instance.data[row * bounds.width + column],
      );
  }
}

/** One instance covering both: their bounds' union, the larger value wherever either has one. */
function unite(first: InstanceMask, second: InstanceMask): InstanceMask {
  const x = Math.min(first.bounds.x, second.bounds.x);
  const y = Math.min(first.bounds.y, second.bounds.y);
  const bounds = {
    x,
    y,
    width:
      Math.max(
        first.bounds.x + first.bounds.width,
        second.bounds.x + second.bounds.width,
      ) - x,
    height:
      Math.max(
        first.bounds.y + first.bounds.height,
        second.bounds.y + second.bounds.height,
      ) - y,
  };
  const united = {
    bounds,
    data: new Uint8Array(bounds.width * bounds.height),
    score: Math.max(first.score, second.score),
  };
  for (const part of [first, second]) addInto(united, part);
  return united;
}

/** Whether two instances are one seen twice: they share pixels, at least SAME_INSTANCE_SHARE of the smaller one's. */
function isSameInstance(first: InstanceMask, second: InstanceMask): boolean {
  const shared = sharedArea(first, second);
  return (
    shared > 0 &&
    shared >= SAME_INSTANCE_SHARE * Math.min(areaOf(first), areaOf(second))
  );
}

/** `kept` with `found` added: merged with every kept instance it is the same as, else as a new one, last. */
export function addInstance(
  kept: readonly InstanceMask[],
  found: InstanceMask,
): InstanceMask[] {
  const same = kept.filter((instance) => isSameInstance(instance, found));
  return [
    ...kept.filter((instance) => !same.includes(instance)),
    same.reduce(unite, found),
  ];
}

/**
 * `instances` as a reader goes through them: in lines from the top, each line from the left. A line starts at the highest
 * instance left and takes every instance whose top lies no lower than that one's middle.
 */
export function readingOrder(
  instances: readonly InstanceMask[],
): InstanceMask[] {
  const byTop = instances.toSorted(
    (first, second) => first.bounds.y - second.bounds.y,
  );
  const lines: InstanceMask[][] = [];
  let lineMiddle = Number.NEGATIVE_INFINITY;
  for (const instance of byTop) {
    if (instance.bounds.y > lineMiddle) {
      lines.push([]);
      lineMiddle = instance.bounds.y + instance.bounds.height / 2;
    }
    lines[lines.length - 1].push(instance);
  }
  return lines.flatMap((line) =>
    line.toSorted((first, second) => first.bounds.x - second.bounds.x),
  );
}

/** Every instance of `found` added up at the photo's size: the larger value per pixel. */
export function unionMask(found: FoundInstances): GrayImage {
  const { width, height } = found;
  const mask = {
    bounds: { x: 0, y: 0, width, height },
    data: new Uint8Array(width * height),
  };
  for (const instance of found.instances) addInto(mask, instance);
  return { width, height, data: mask.data };
}

/** The instances of `found` but those at the `excluded` indices, added up as `unionMask` does. */
export function includedMask(
  found: FoundInstances,
  excluded: readonly number[],
): GrayImage {
  return unionMask({
    ...found,
    instances: found.instances.filter((_, index) => !excluded.includes(index)),
  });
}
