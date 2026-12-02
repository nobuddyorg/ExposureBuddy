import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { containsPoint } from '../containsPoint';
import type { GrayImage, Rect } from '../types';
import { FILL_LONG_EDGE, fillTiles } from './fillTiles';

const SIDE = 512;

function holesAt(
  width: number,
  height: number,
  points: readonly (readonly [number, number])[],
  value = 255,
): GrayImage {
  const data = new Uint8Array(width * height);
  for (const [x, y] of points) data[y * width + x] = value;
  return { width, height, data };
}

const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

describe('fillTiles', () => {
  it('plans no pass for a picture without a hole', () => {
    expect(fillTiles(holesAt(900, 700, []), SIDE)).toEqual([]);
  });

  it('counts a pixel as hole from 128 on', () => {
    expect(fillTiles(holesAt(300, 200, [[5, 5]], 127), SIDE)).toEqual([]);
    expect(fillTiles(holesAt(300, 200, [[5, 5]], 128), SIDE)).toHaveLength(1);
  });

  it('sees a picture smaller than the model whole, in one pass', () => {
    const whole = { x: 0, y: 0, width: 471, height: 344 };
    expect(
      fillTiles(
        holesAt(471, 344, [
          [0, 0],
          [470, 343],
        ]),
        SIDE,
      ),
    ).toEqual([{ crop: whole, cell: whole }]);
  });

  it('cuts a larger picture into cells of at most three quarters of a crop, and centres the crop on the cell with the hole', () => {
    // 1600 wide: five cells of 320; 800 high: three cells, at 0, 266 and 533.
    expect(fillTiles(holesAt(1600, 800, [[700, 300]]), SIDE)).toEqual([
      {
        cell: { x: 640, y: 266, width: 320, height: 267 },
        crop: { x: 544, y: 144, width: SIDE, height: SIDE },
      },
    ]);
  });

  it('moves a crop at an edge of the picture back inside it', () => {
    const [first, last] = fillTiles(
      holesAt(1600, 800, [
        [0, 0],
        [1599, 799],
      ]),
      SIDE,
    );
    expect(first).toEqual({
      cell: { x: 0, y: 0, width: 320, height: 266 },
      crop: { x: 0, y: 0, width: SIDE, height: SIDE },
    });
    expect(last).toEqual({
      cell: { x: 1280, y: 533, width: 320, height: 267 },
      crop: { x: 1088, y: 288, width: SIDE, height: SIDE },
    });
  });

  it('cuts only the long side of a narrow picture, the short one whole', () => {
    expect(fillTiles(holesAt(1000, 100, [[999, 50]]), SIDE)).toEqual([
      {
        cell: { x: 666, y: 0, width: 334, height: 100 },
        crop: { x: 488, y: 0, width: SIDE, height: 100 },
      },
    ]);
  });

  it('goes in reading order: a row of cells before the next', () => {
    const tiles = fillTiles(
      holesAt(1600, 800, [
        [10, 700],
        [1500, 10],
      ]),
      SIDE,
    );
    expect(tiles.map(({ cell }) => [cell.x, cell.y])).toEqual([
      [1280, 0],
      [0, 533],
    ]);
  });

  it('reads a larger picture at about the Standard scale: the crop grows with the long edge', () => {
    const [tile] = fillTiles(holesAt(2 * FILL_LONG_EDGE, 100, [[0, 0]]), SIDE);
    expect(tile.crop).toEqual({ x: 0, y: 0, width: 2 * SIDE, height: 100 });
    expect(tile.cell).toEqual({ x: 0, y: 0, width: 640, height: 100 });
  });

  it('keeps the model side for a picture at the Standard size or below', () => {
    const [tile] = fillTiles(holesAt(FILL_LONG_EDGE, 600, [[0, 0]]), SIDE);
    expect(tile.crop.width).toBe(SIDE);
  });

  it('puts every hole pixel in exactly one cell, every cell inside its crop and every crop inside the picture', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 900 }),
        fc.integer({ min: 1, max: 900 }),
        fc.array(
          fc.tuple(
            fc.double({ min: 0, max: 0.999, noNaN: true }),
            fc.double({ min: 0, max: 0.999, noNaN: true }),
          ),
          {
            maxLength: 6,
          },
        ),
        fc.integer({ min: 64, max: 600 }),
        (width, height, spots, side) => {
          const points = spots.map(
            ([u, v]) =>
              [Math.floor(u * width), Math.floor(v * height)] as const,
          );
          const tiles = fillTiles(holesAt(width, height, points), side);
          const picture = { x: 0, y: 0, width, height };
          for (const { crop, cell } of tiles) {
            expect(inside(cell, crop)).toBe(true);
            expect(inside(crop, picture)).toBe(true);
            expect(crop.width).toBe(Math.min(width, side));
            expect(crop.height).toBe(Math.min(height, side));
          }
          for (const [x, y] of points)
            expect(
              tiles.filter(({ cell }) => containsPoint(cell, { x, y })),
            ).toHaveLength(1);
        },
      ),
    );
  });
});
