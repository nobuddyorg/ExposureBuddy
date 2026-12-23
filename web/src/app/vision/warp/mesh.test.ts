import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  flatMesh,
  isFlat,
  meshRows,
  nodeCentre,
  nodeCoordinate,
  type DisplacementMesh,
} from './mesh';

function rowOfShifts(
  mesh: DisplacementMesh,
  size: { width: number; height: number },
  y: number,
) {
  const shifts = {
    dx: new Float32Array(size.width),
    dy: new Float32Array(size.width),
  };
  meshRows(mesh, size)(y, shifts);
  return { dx: Array.from(shifts.dx), dy: Array.from(shifts.dy) };
}

// Two by two nodes over a 20 × 20 image: pixel 7 lies a quarter of the way from the first node to the second, pixel 12 three quarters.
const GRID: DisplacementMesh = {
  columns: 2,
  rows: 2,
  dx: Float32Array.of(0, 4, 8, 12),
  dy: Float32Array.of(-2, -2, 2, 2),
};
const SIZE = { width: 20, height: 20 };

describe('flatMesh and isFlat', () => {
  it('makes a grid of zeros, one node by default', () => {
    expect(flatMesh()).toEqual({
      columns: 1,
      rows: 1,
      dx: Float32Array.of(0),
      dy: Float32Array.of(0),
    });
    const mesh = flatMesh(3, 2);
    expect(mesh.dx).toHaveLength(6);
    expect(mesh.dy).toHaveLength(6);
    expect(isFlat(mesh)).toBe(true);
  });

  it('calls a mesh flat only when no node shifts, in either direction', () => {
    const along = flatMesh(2, 1);
    along.dx[1] = 0.25;
    const down = flatMesh(2, 1);
    down.dy[0] = -0.25;
    expect(isFlat(along)).toBe(false);
    expect(isFlat(down)).toBe(false);
  });
});

describe('nodeCoordinate and nodeCentre', () => {
  it('puts each node at the centre of its tile and clamps past the outer ones', () => {
    expect(nodeCentre(0, 40, 2)).toBe(9.5);
    expect(nodeCentre(1, 40, 2)).toBe(29.5);
    expect(nodeCoordinate(9.5, 40, 2)).toBe(0);
    expect(nodeCoordinate(19.5, 40, 2)).toBe(0.5);
    expect(nodeCoordinate(0, 40, 2)).toBe(0);
    expect(nodeCoordinate(39, 40, 2)).toBe(1);
  });

  it('inverts one another between the outer nodes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 100, max: 4000 }),
        fc.nat(),
        (count, extent, pick) => {
          const node = pick % count;
          expect(
            nodeCoordinate(nodeCentre(node, extent, count), extent, count),
          ).toBeCloseTo(node, 9);
        },
      ),
    );
  });
});

describe('meshRows', () => {
  it('interpolates bilinearly between the nodes', () => {
    const near = rowOfShifts(GRID, SIZE, 7);
    // Down a quarter: the columns' nodes are 2 and 6 in x; across a quarter of that.
    expect(near.dx[7]).toBeCloseTo(3, 5);
    expect(near.dy[7]).toBeCloseTo(-1, 5);
    const far = rowOfShifts(GRID, SIZE, 12);
    expect(far.dx[12]).toBeCloseTo(9, 5);
    expect(far.dy[12]).toBeCloseTo(1, 5);
  });

  it('interpolates between inner nodes, along both directions of each shift', () => {
    // Three by three nodes over 30 × 30: pixel 19 lies 1.45 nodes in; dx grows by column, dy by row and column.
    const mesh: DisplacementMesh = {
      columns: 3,
      rows: 3,
      dx: Float32Array.from({ length: 9 }, (_, node) => (node % 3) * 4),
      dy: Float32Array.from(
        { length: 9 },
        (_, node) => Math.floor(node / 3) * 4 + (node % 3) * 2,
      ),
    };
    const { dx, dy } = rowOfShifts(mesh, { width: 30, height: 30 }, 19);
    expect(dx).toHaveLength(30);
    expect(dx[19]).toBeCloseTo(5.8, 5);
    expect(dy[19]).toBeCloseTo(8.7, 5);
  });

  it('mixes only the two nodes around a pixel, in every interval of a mesh that does not grow evenly', () => {
    const mesh: DisplacementMesh = {
      columns: 4,
      rows: 1,
      dx: Float32Array.of(0, 8, -4, 6),
      dy: Float32Array.of(5, -3, 1, 9),
    };
    // Tiles of 10 px: pixels 7, 17 and 27 lie a quarter of the way into the first, second and third interval.
    const { dx, dy } = rowOfShifts(mesh, { width: 40, height: 10 }, 4);
    expect([dx[7], dx[17], dx[27]]).toEqual([2, 5, -1.5]);
    expect([dy[7], dy[17], dy[27]]).toEqual([3, -2, 3]);
  });

  it('holds the outer nodes beyond them', () => {
    const above = rowOfShifts(GRID, SIZE, 0);
    expect(above.dx.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(above.dx.slice(15)).toEqual([4, 4, 4, 4, 4]);
    expect(above.dy.every((value) => value === -2)).toBe(true);
    const below = rowOfShifts(GRID, SIZE, 19);
    expect(below.dx[0]).toBe(8);
    expect(below.dx[19]).toBe(12);
    expect(below.dy.every((value) => value === 2)).toBe(true);
  });

  it('shifts every pixel alike under a mesh that shifts every node alike', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.float({ min: -8, max: 8, noNaN: true }),
        fc.integer({ min: 0, max: 29 }),
        (columns, rows, shift, y) => {
          const mesh = flatMesh(columns, rows);
          mesh.dx.fill(shift);
          mesh.dy.fill(-shift);
          const { dx, dy } = rowOfShifts(mesh, { width: 25, height: 30 }, y);
          for (const value of dx)
            expect(value).toBeCloseTo(Math.fround(shift), 5);
          for (const value of dy)
            expect(value).toBeCloseTo(-Math.fround(shift), 5);
        },
      ),
    );
  });
});
