import { indices } from '../indices';
import type { GrayImage } from '../types';
import type { FoundInstances, InstanceMask } from './instanceMask';

/** Two instances that share at least this share of the smaller one's pixels are one instance seen twice, as overlapping passes see it. */
export const SAME_INSTANCE_SHARE = 0.5;

/** From this intersection over union on, a close-up shows the person the whole-photo pass saw, with the finer outline. */
export const SAME_OUTLINE_IOU = 0.5;

/** How many pixels of a mask are marked. */
export function markedArea(mask: Pick<GrayImage, 'data'>): number {
  let area = 0;
  for (const value of mask.data) if (value > 0) area += 1;
  return area;
}

/** How many pixels are on both instances. */
function sharedArea(first: InstanceMask, second: InstanceMask): number {
  const [one, other] = [first.bounds, second.bounds];
  const left = Math.max(one.x, other.x);
  const top = Math.max(one.y, other.y);
  const right = Math.min(one.x + one.width, other.x + other.width);
  const bottom = Math.min(one.y + one.height, other.y + other.height);
  const columns = indices(right - left);
  let shared = 0;
  for (const row of indices(bottom - top)) {
    const inFirst = (top + row - one.y) * one.width + left - one.x;
    const inSecond = (top + row - other.y) * other.width + left - other.x;
    for (const column of columns)
      if (
        first.data[inFirst + column] > 0 &&
        second.data[inSecond + column] > 0
      )
        shared += 1;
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
    shared >=
      SAME_INSTANCE_SHARE * Math.min(markedArea(first), markedArea(second))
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

/** `instances` with every one seen more than once merged, added one after the other (`addInstance`). */
export function mergeInstances(
  instances: readonly InstanceMask[],
): InstanceMask[] {
  return instances.reduce<InstanceMask[]>(addInstance, []);
}

/** Whether two instances have the same outline: they share at least SAME_OUTLINE_IOU of the pixels on either. */
function haveSameOutline(first: InstanceMask, second: InstanceMask): boolean {
  const shared = sharedArea(first, second);
  return (
    shared > 0 &&
    shared >=
      SAME_OUTLINE_IOU * (markedArea(first) + markedArea(second) - shared)
  );
}

/**
 * The instances of a pass over the `whole` photo and of the `closeUps`, each person once. Shrunk to the model's input, the whole
 * photo gives outlines pixels too wide, so what a close-up shows with the same outline is taken from the close-up alone.
 */
export function preferCloseUps(
  whole: readonly InstanceMask[],
  closeUps: readonly InstanceMask[],
): InstanceMask[] {
  const seenFromAfar = whole.filter(
    (coarse) => !closeUps.some((fine) => haveSameOutline(coarse, fine)),
  );
  return mergeInstances([...seenFromAfar, ...closeUps]);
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
