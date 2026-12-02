import type { Point, Rect, Size } from '../types';

/** Throws a RangeError unless `rect` is a non-empty rectangle of whole pixels inside `image`. */
export function requireInside(image: Size, rect: Rect): void {
  const { x, y, width, height } = rect;
  const whole = [x, y, width, height].every(Number.isInteger);
  if (
    !whole ||
    width < 1 ||
    height < 1 ||
    x < 0 ||
    y < 0 ||
    x + width > image.width ||
    y + height > image.height
  ) {
    throw new RangeError(
      `${width} × ${height} at (${x}, ${y}) is not inside the ${image.width} × ${image.height} image.`,
    );
  }
}

/** Whether `point` lies on `rect`: its left and top edges included, its right and bottom edges not. */
export function containsPoint(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.y >= rect.y &&
    point.x < rect.x + rect.width &&
    point.y < rect.y + rect.height
  );
}
