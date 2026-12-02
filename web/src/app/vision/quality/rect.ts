import type { Rect, Size } from '../types';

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
