import { describe, expect, it } from 'vitest';

import { requireInside } from './rect';

const image = { width: 10, height: 8 };

describe('requireInside', () => {
  it('accepts a rectangle that fills the image exactly, or a single pixel in a corner', () => {
    expect(() =>
      requireInside(image, { x: 0, y: 0, width: 10, height: 8 }),
    ).not.toThrow();
    expect(() =>
      requireInside(image, { x: 9, y: 7, width: 1, height: 1 }),
    ).not.toThrow();
  });

  it.each([
    ['past the right edge', { x: 1, y: 0, width: 10, height: 8 }],
    ['past the bottom edge', { x: 0, y: 1, width: 10, height: 8 }],
    ['left of the image', { x: -1, y: 0, width: 2, height: 2 }],
    ['above the image', { x: 0, y: -1, width: 2, height: 2 }],
    ['without width', { x: 0, y: 0, width: 0, height: 2 }],
    ['without height', { x: 0, y: 0, width: 2, height: 0 }],
    ['at a fraction of a pixel', { x: 0.5, y: 0, width: 2, height: 2 }],
    ['of a fractional height', { x: 0, y: 0, width: 2, height: 2.5 }],
  ])('refuses a rectangle %s, naming it', (_, rect) => {
    expect(() => requireInside(image, rect)).toThrow(RangeError);
    expect(() => requireInside(image, rect)).toThrow(
      `${rect.width} × ${rect.height} at (${rect.x}, ${rect.y}) is not inside the 10 × 8 image.`,
    );
  });
});
