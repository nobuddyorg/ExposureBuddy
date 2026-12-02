import { EMPTY_SCENE, KEEP_GHOSTS, stretchMask } from '../stack/ghostMask';
import type { GrayImage, Point } from '../types';
import { includedMask, isOnInstance, type FoundInstances } from './instances';

/** A cell the brush painted in: the effect covers it, whatever the model found there. The ghost brush's keep value. */
export const PAINTED_IN = KEEP_GHOSTS;
/** A cell the brush painted out: it stays as photographed. The ghost brush's empty value. */
export const PAINTED_OUT = EMPTY_SCENE;
/** A cell nobody painted: what the model found there counts. */
export const UNPAINTED = 128;

/** What the user changed of what the model found in one photo. */
export interface PeopleEdit {
  /** Indices into the instances found that the effect leaves out. */
  readonly excluded: readonly number[];
  /** A grid stretched over the photo, PAINTED_IN, PAINTED_OUT or UNPAINTED per cell. */
  readonly painted: GrayImage;
}

/** What a result opens with: every instance in, nothing painted (one cell stretched over the whole photo). */
export const NO_EDIT: PeopleEdit = {
  excluded: [],
  painted: { width: 1, height: 1, data: Uint8Array.of(UNPAINTED) },
};

/** The mask the effect covers, at the size `found` was found at: the instances left in, then the painted cells over them. */
export function editedMask(found: FoundInstances, edit: PeopleEdit): GrayImage {
  const mask = includedMask(found, edit.excluded);
  const painted = stretchMask(edit.painted, {
    width: found.width,
    height: found.height,
  });
  painted.data.forEach((cell, pixel) => {
    if (cell !== UNPAINTED) mask.data[pixel] = cell;
  });
  return mask;
}

/** The indices of the instances of `found` that cover the pixel at `point`, in order; empty beside them all. */
export function instancesAt(found: FoundInstances, point: Point): number[] {
  const pixel = { x: Math.floor(point.x), y: Math.floor(point.y) };
  return found.instances.flatMap((instance, index) =>
    isOnInstance(instance, pixel) ? [index] : [],
  );
}

/** `edit` with the instance at `index` left out, or brought back if it was. */
export function toggleInstance(edit: PeopleEdit, index: number): PeopleEdit {
  const excluded = edit.excluded.includes(index)
    ? edit.excluded.filter((other) => other !== index)
    : [...edit.excluded, index];
  return { ...edit, excluded };
}

/** Whether two edits give the same mask: the same instances left out, in any order, and the same cells painted. */
export function sameEdit(first: PeopleEdit, second: PeopleEdit): boolean {
  const sorted = (excluded: readonly number[]) =>
    excluded.toSorted((one, other) => one - other).join();
  return (
    sorted(first.excluded) === sorted(second.excluded) &&
    first.painted.width === second.painted.width &&
    first.painted.height === second.painted.height &&
    first.painted.data.every((cell, at) => cell === second.painted.data[at])
  );
}
