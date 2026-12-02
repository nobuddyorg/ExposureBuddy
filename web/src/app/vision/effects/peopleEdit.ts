import { EMPTY_SCENE, KEEP_GHOSTS } from '../stack/ghostMask';
import type { GrayImage, Point } from '../types';
import { isOnInstance, type FoundInstances } from './instanceMask';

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
