import { describe, expect, it } from 'vitest';

import { containsPoint } from './containsPoint';

describe('containsPoint', () => {
  const rect = { x: 2, y: 3, width: 4, height: 5 };

  it('takes the left and top edges and every point between, up to the right and bottom edges', () => {
    expect(containsPoint(rect, { x: 2, y: 3 })).toBe(true);
    expect(containsPoint(rect, { x: 5.9, y: 7.9 })).toBe(true);
  });

  it.each([
    ['left of it', { x: 1.9, y: 4 }],
    ['above it', { x: 3, y: 2.9 }],
    ['on its right edge', { x: 6, y: 4 }],
    ['on its bottom edge', { x: 3, y: 8 }],
  ])('leaves out a point %s', (_, point) => {
    expect(containsPoint(rect, point)).toBe(false);
  });
});
