import { containsPoint } from '../containsPoint';
import type { Point, Rect, Size } from '../types';

/** One instance found in a photo, cut to the smallest rectangle that holds it. */
export interface InstanceMask {
  /** Where it lies in the photo. */
  readonly bounds: Rect;
  /** `bounds.width × bounds.height` bytes, row by row: 255 on the instance, 0 beside it. */
  readonly data: Uint8Array;
  /** How sure the model is, 0–1, that it shows one of the wanted classes; an instance seen twice keeps the surer. */
  readonly score: number;
}

/** The instances found in a photo of `width × height`, each one once. */
export interface FoundInstances extends Size {
  readonly instances: readonly InstanceMask[];
}

/** Whether the photo's pixel at `point` (whole coordinates) is on `instance`. */
export function isOnInstance(instance: InstanceMask, point: Point): boolean {
  const { bounds } = instance;
  return (
    containsPoint(bounds, point) &&
    instance.data[(point.y - bounds.y) * bounds.width + point.x - bounds.x] > 0
  );
}
