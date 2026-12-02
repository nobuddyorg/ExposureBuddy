import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { detectionRegions, planTiles } from './tiles';
import { DETECTION_DETAILS } from './detectionDetail';

const startsOf = (
  tiles: readonly { x: number; y: number }[],
  axis: 'x' | 'y',
) => [...new Set(tiles.map((tile) => tile[axis]))];

describe('planTiles', () => {
  it('covers a 1600 × 900 photo with 6 × 3 squares of 384, a quarter overlapping, the last flush with the edge', () => {
    const tiles = planTiles({ width: 1600, height: 900 }, 384);
    expect(tiles).toHaveLength(18);
    expect(startsOf(tiles, 'x')).toEqual([0, 243, 486, 730, 973, 1216]);
    expect(startsOf(tiles, 'y')).toEqual([0, 258, 516]);
    expect(
      new Set(tiles.map((tile) => `${tile.width}×${tile.height}`)),
    ).toEqual(new Set(['384×384']));
  });

  it('goes row by row', () => {
    const tiles = planTiles({ width: 640, height: 480 }, 384);
    expect(tiles).toEqual([
      { x: 0, y: 0, width: 384, height: 384 },
      { x: 256, y: 0, width: 384, height: 384 },
      { x: 0, y: 96, width: 384, height: 384 },
      { x: 256, y: 96, width: 384, height: 384 },
    ]);
  });

  it('puts a tile three quarters of a tile after the last when the photo is that much longer', () => {
    expect(startsOf(planTiles({ width: 672, height: 384 }, 384), 'x')).toEqual([
      0, 288,
    ]);
    expect(startsOf(planTiles({ width: 673, height: 384 }, 384), 'x')).toEqual([
      0, 145, 289,
    ]);
  });

  it('takes a side no longer than a tile in one window of its own length', () => {
    expect(planTiles({ width: 384, height: 200 }, 384)).toEqual([
      { x: 0, y: 0, width: 384, height: 200 },
    ]);
    expect(planTiles({ width: 300, height: 500 }, 384)).toEqual([
      { x: 0, y: 0, width: 300, height: 384 },
      { x: 0, y: 116, width: 300, height: 384 },
    ]);
  });

  it('covers every pixel, stays inside the photo, and overlaps a neighbour by a quarter, give or take a rounded pixel', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 50, max: 1700 }),
        fc.integer({ min: 50, max: 1700 }),
        fc.integer({ min: 64, max: 512 }),
        (width, height, tile) => {
          const covered = new Uint8Array(width * height);
          const tiles = planTiles({ width, height }, tile);
          for (const one of tiles) {
            expect(one.x).toBeGreaterThanOrEqual(0);
            expect(one.y).toBeGreaterThanOrEqual(0);
            expect(one.x + one.width).toBeLessThanOrEqual(width);
            expect(one.y + one.height).toBeLessThanOrEqual(height);
            for (let y = one.y; y < one.y + one.height; y += 1)
              covered.fill(1, y * width + one.x, y * width + one.x + one.width);
          }
          expect(covered.every((value) => value === 1)).toBe(true);
          const columns = startsOf(tiles, 'x');
          for (const [index, start] of columns.slice(1).entries())
            expect(start - columns[index]).toBeLessThanOrEqual(tile * 0.75 + 1);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('detectionRegions', () => {
  const size = { width: 1600, height: 900 };

  it('is the whole photo alone when fast', () => {
    expect(detectionRegions(size, { detail: 'fast', tile: 384 })).toEqual([
      { x: 0, y: 0, width: 1600, height: 900 },
    ]);
  });

  it('is the whole photo, then its tiles, when thorough: 19 passes over a 16:9 photo at 1600 px', () => {
    const regions = detectionRegions(size, { detail: 'thorough', tile: 384 });
    expect(regions).toHaveLength(19);
    expect(regions[0]).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
    expect(regions.slice(1)).toEqual(planTiles(size, 384));
  });

  it('starts with the whole photo whatever the detail', () => {
    for (const detail of DETECTION_DETAILS)
      expect(detectionRegions(size, { detail, tile: 384 })[0]).toEqual({
        x: 0,
        y: 0,
        ...size,
      });
  });
});
