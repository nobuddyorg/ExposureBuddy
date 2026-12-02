import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GrayImage, Size } from '../types';
import { paintStroke } from './brush';

const PAINT = 255;

function blank(size: Size, fill = 0): GrayImage {
  return { ...size, data: new Uint8Array(size.width * size.height).fill(fill) };
}

/** The mask as rows of '#' (the painted value) and '.', so an expected shape reads as a picture. */
function picture(mask: GrayImage, value = PAINT): string[] {
  return Array.from({ length: mask.height }, (_, y) =>
    Array.from(mask.data.subarray(y * mask.width, (y + 1) * mask.width))
      .map((cell) => (cell === value ? '#' : '.'))
      .join(''),
  );
}

describe('paintStroke', () => {
  it('paints a dab as the cells whose centre lies within the radius, the rim included', () => {
    const mask = blank({ width: 7, height: 7 });
    paintStroke(mask, {
      from: { x: 3.5, y: 3.5 },
      to: { x: 3.5, y: 3.5 },
      radius: 2,
      value: PAINT,
    });
    expect(picture(mask)).toEqual([
      '.......',
      '...#...',
      '..###..',
      '.#####.',
      '..###..',
      '...#...',
      '.......',
    ]);
  });

  it('paints a drag as a capsule: the segment widened by the radius, round at both ends', () => {
    const mask = blank({ width: 9, height: 5 });
    paintStroke(mask, {
      from: { x: 2.5, y: 2.5 },
      to: { x: 6.5, y: 2.5 },
      radius: 1.5,
      value: PAINT,
    });
    expect(picture(mask)).toEqual([
      '.........',
      '.#######.',
      '.#######.',
      '.#######.',
      '.........',
    ]);
  });

  it('measures the distance to the nearest point of a slanted segment, not to its ends', () => {
    const mask = blank({ width: 6, height: 6 });
    paintStroke(mask, {
      from: { x: 0.5, y: 0.5 },
      to: { x: 5.5, y: 5.5 },
      radius: 0.5,
      value: PAINT,
    });
    expect(picture(mask)).toEqual([
      '#.....',
      '.#....',
      '..#...',
      '...#..',
      '....#.',
      '.....#',
    ]);
  });

  it('paints the same capsule whichever end the drag starts from', () => {
    const forward = blank({ width: 8, height: 6 });
    const backward = blank({ width: 8, height: 6 });
    const ends = [
      { x: 1.2, y: 4.7 },
      { x: 6.9, y: 0.4 },
    ];
    paintStroke(forward, {
      from: ends[0],
      to: ends[1],
      radius: 1.3,
      value: PAINT,
    });
    paintStroke(backward, {
      from: ends[1],
      to: ends[0],
      radius: 1.3,
      value: PAINT,
    });
    expect(picture(forward)).toEqual(picture(backward));
    expect(picture(forward)).toEqual([
      '.....###',
      '...#####',
      '..####..',
      '.####...',
      '####....',
      '##......',
    ]);
  });

  it('clips at the edges without wrapping onto the next or the previous row', () => {
    const mask = blank({ width: 5, height: 4 });
    paintStroke(mask, {
      from: { x: 0, y: 2 },
      to: { x: 0, y: 2 },
      radius: 1.2,
      value: PAINT,
    });
    paintStroke(mask, {
      from: { x: 5, y: 0 },
      to: { x: 5, y: 0 },
      radius: 1,
      value: PAINT,
    });
    expect(picture(mask)).toEqual(['....#', '#....', '#....', '.....']);
  });

  it('writes its value and leaves every other cell as it was', () => {
    const mask = blank({ width: 4, height: 1 }, PAINT);
    paintStroke(mask, {
      from: { x: 1, y: 0.5 },
      to: { x: 1, y: 0.5 },
      radius: 0.6,
      value: 0,
    });
    expect(Array.from(mask.data)).toEqual([0, 0, PAINT, PAINT]);
  });

  it('paints every cell within the radius of the segment and none further out', () => {
    const size = { width: 12, height: 9 };
    const coordinate = (max: number) =>
      fc.double({ min: -2, max: max + 2, noNaN: true });
    const point = fc.record({
      x: coordinate(size.width),
      y: coordinate(size.height),
    });
    fc.assert(
      fc.property(
        point,
        point,
        fc.double({ min: 0, max: 5, noNaN: true }),
        (from, to, radius) => {
          const mask = blank(size);
          paintStroke(mask, { from, to, radius, value: PAINT });
          mask.data.forEach((cell, index) => {
            const centre = {
              x: (index % size.width) + 0.5,
              y: Math.floor(index / size.width) + 0.5,
            };
            const distance = distanceToSegment(centre, from, to);
            // Away from the rim by more than the sampling step, so the two measures cannot disagree.
            if (distance < radius - 0.02) expect(cell).toBe(PAINT);
            if (distance > radius + 0.02) expect(cell).toBe(0);
          });
        },
      ),
    );
  });
});

// Sampled every 0.01 cell along the segment (so within 0.005 of exact): an independent, slow check of the projection the brush computes.
function distanceToSegment(
  point: { x: number; y: number },
  from: { x: number; y: number },
  to: { x: number; y: number },
): number {
  const steps = Math.max(
    1,
    Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 0.01),
  );
  let nearest = Number.POSITIVE_INFINITY;
  for (let step = 0; step <= steps; step += 1) {
    const dx = point.x - (from.x + ((to.x - from.x) * step) / steps);
    const dy = point.y - (from.y + ((to.y - from.y) * step) / steps);
    nearest = Math.min(nearest, dx * dx + dy * dy);
  }
  return Math.sqrt(nearest);
}
