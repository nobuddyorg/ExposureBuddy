import type { Point, Rect } from './types';

/** Whether `point` lies on `rect`: its left and top edges included, its right and bottom edges not. */
export function containsPoint(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.y >= rect.y &&
    point.x < rect.x + rect.width &&
    point.y < rect.y + rect.height
  );
}
