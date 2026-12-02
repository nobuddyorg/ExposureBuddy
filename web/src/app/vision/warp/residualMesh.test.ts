import { describe, expect, it } from 'vitest';

import { flatGray } from '../features/synthetic.test-support';
import { identityHomography } from '../geometry/homography';
import { translationHomography } from '../geometry/homography.test-support';
import type { GrayImage } from '../types';
import { nodeCentre } from './mesh';
import { chooseSquares } from './meshSquares';
import { smoothScene } from './meshScene.test-support';
import {
  OUTLIER_DISTANCE,
  SHIFT_PRECISION,
  filled,
  measureMesh,
  withoutOutliers,
} from './residualMesh';

const grid = (columns: number, rows: number, values: readonly number[]) => ({
  columns,
  rows,
  dx: Float64Array.from(values),
  dy: Float64Array.from(values, (value) => -value),
});

describe('withoutOutliers', () => {
  it('drops a tile that strays from its neighbours’ median, and keeps one within reach', () => {
    const stray = OUTLIER_DISTANCE / Math.SQRT2 + 0.01;
    const near = OUTLIER_DISTANCE / Math.SQRT2 - 0.01;
    const kept = withoutOutliers(
      grid(3, 3, [1, 1, 1, 1, 1 + stray, 1, 1, 1, 1]),
    );
    expect(Number.isNaN(kept.dx[4])).toBe(true);
    expect(Number.isNaN(kept.dy[4])).toBe(true);
    expect(kept.dx.filter(Number.isNaN)).toHaveLength(1);
    const close = withoutOutliers(
      grid(3, 3, [1, 1, 1, 1, 1 + near, 1, 1, 1, 1]),
    );
    expect(close.dx[4]).toBe(1 + near);
  });

  it('drops a tile no neighbour was measured beside, and cannot judge one with a single neighbour', () => {
    const lonely = withoutOutliers(grid(3, 1, [5, NaN, NaN]));
    expect(Number.isNaN(lonely.dx[0])).toBe(true);
    const pair = withoutOutliers(grid(3, 1, [5, -5, NaN]));
    expect(Array.from(pair.dx.subarray(0, 2))).toEqual([5, -5]);
  });

  it('judges a tile between exactly two neighbours against their median, and keeps one exactly at the distance', () => {
    const stray = withoutOutliers(grid(3, 1, [0, OUTLIER_DISTANCE + 1, 0]));
    expect(Number.isNaN(stray.dx[1])).toBe(true);
    expect([stray.dx[0], stray.dx[2]]).toEqual([0, 0]);
    const edge = withoutOutliers({
      columns: 3,
      rows: 1,
      dx: Float64Array.of(0, OUTLIER_DISTANCE, 0),
      dy: Float64Array.of(0, 0, 0),
    });
    expect(edge.dx[1]).toBe(OUTLIER_DISTANCE);
  });

  it('takes the median of an even and of an odd count of neighbours', () => {
    const across = (columns: number, values: readonly number[]) => ({
      columns,
      rows: values.length / columns,
      dx: Float64Array.from(values),
      dy: new Float64Array(values.length),
    });
    // The median of 0 and 4 is 2, which 4.5 strays from.
    const even = withoutOutliers(across(3, [0, 4.5, 4]));
    expect(Number.isNaN(even.dx[1])).toBe(true);
    // Tile 0 between 0, 5 and 5 sits on their median; tile 1 strays from 5, 5 and 5.
    const odd = withoutOutliers(across(2, [5, 0, 5, 5]));
    expect(odd.dx[0]).toBe(5);
    expect(Number.isNaN(odd.dx[1])).toBe(true);
  });

  it('judges against the median, so one wild neighbour does not drag a tile out', () => {
    const kept = withoutOutliers(grid(3, 3, [0, 0, 0, 0, 0, 0, 0, 0, 40]));
    expect(Array.from(kept.dx.subarray(0, 8))).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(Number.isNaN(kept.dx[8])).toBe(true);
  });
});

describe('filled', () => {
  it('is flat when nothing was measured', () => {
    const mesh = filled(grid(2, 2, [NaN, NaN, NaN, NaN]));
    expect(mesh.columns).toBe(2);
    expect(Array.from(mesh.dx)).toEqual([0, 0, 0, 0]);
  });

  it('keeps the measured tiles and fills the rest ring by ring from their filled neighbours', () => {
    const mesh = filled(grid(4, 1, [2, NaN, NaN, 6]));
    expect(Array.from(mesh.dx)).toEqual([2, 2, 6, 6]);
    const corner = filled(
      grid(3, 3, [3, NaN, NaN, NaN, NaN, NaN, NaN, NaN, 9]),
    );
    // The first ring averages what it reaches; the centre, reached by both, averages them.
    expect(Array.from(corner.dx)).toEqual([3, 3, 6, 3, 6, 9, 6, 9, 9]);
    // The last column's neighbours stop at the row's end: tile 2 is reached from tile 5 alone.
    const wrapped = filled(grid(3, 2, [NaN, NaN, NaN, 6, NaN, 0]));
    expect(Array.from(wrapped.dx)).toEqual([6, 3, 0, 6, 3, 0]);
    expect(Array.from(corner.dy)).toEqual(
      Array.from(corner.dx, (value) => -value),
    );
  });
});

// The leftover a lens and a hand leave: a shift that grows across the frame, as a homography cannot follow.
const field = (x: number, y: number) =>
  [1.2 - x / 200, -0.8 + y / 150] as const;
const SIZE = { width: 320, height: 256 };

describe('measureMesh', () => {
  const reference = smoothScene(SIZE);
  const squares = chooseSquares(reference);
  const frame = smoothScene(SIZE, {
    toScene: (x, y) => {
      // The frame shows at p + d(p) what the reference shows at p; one fixed-point step finds p for a slowly varying d.
      const [dx, dy] = field(x, y);
      const [ddx, ddy] = field(x - dx, y - dy);
      return [x - ddx, y - ddy];
    },
  });

  it('recovers a smooth field of known shifts at the tiles, to a few tenths of a pixel', () => {
    const { mesh, agreement } = measureMesh(
      frame,
      identityHomography(),
      squares,
    );
    expect(agreement).toBe(1);
    expect(mesh).toMatchObject({
      columns: squares.columns,
      rows: squares.rows,
    });
    for (let row = 0; row < mesh.rows; row += 1)
      for (let column = 0; column < mesh.columns; column += 1) {
        const [dx, dy] = field(
          nodeCentre(column, SIZE.width, mesh.columns),
          nodeCentre(row, SIZE.height, mesh.rows),
        );
        expect(
          Math.abs(mesh.dx[row * mesh.columns + column] - dx),
        ).toBeLessThan(0.25);
        expect(
          Math.abs(mesh.dy[row * mesh.columns + column] - dy),
        ).toBeLessThan(0.25);
      }
    // Kept to the precision, nothing finer.
    for (const value of mesh.dx)
      expect(Number.isInteger(value / SHIFT_PRECISION)).toBe(true);
  });

  it('measures what is left after the homography, not the homography itself', () => {
    // The frame's x is the reference's x + 3.
    const shifted = smoothScene(SIZE, { toScene: (x, y) => [x + 3, y] });
    const { mesh } = measureMesh(shifted, translationHomography(3, 0), squares);
    expect(mesh.dx.every((value) => value === 0)).toBe(true);
    expect(mesh.dy.every((value) => value === 0)).toBe(true);
  });

  it('agrees on the share of squares found, and fully where the reference has none', () => {
    const blank = flatGray(SIZE.width, SIZE.height, 120);
    expect(measureMesh(blank, identityHomography(), squares).agreement).toBe(0);
    const half: GrayImage = {
      ...reference,
      data: Uint8Array.from(reference.data, (value, index) =>
        index % SIZE.width < SIZE.width / 2 ? value : 120,
      ),
    };
    const { agreement } = measureMesh(half, identityHomography(), squares);
    expect(agreement).toBeGreaterThan(0.3);
    expect(agreement).toBeLessThan(0.7);
    expect(
      measureMesh(frame, identityHomography(), chooseSquares(blank)),
    ).toMatchObject({ agreement: 1 });
  });
});
