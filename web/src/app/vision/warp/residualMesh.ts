import { indices } from '../indices';
import type { GrayImage, Homography } from '../types';
import { flatMesh, type DisplacementMesh } from './mesh';
import { SQUARE, type ReferenceSquares } from './meshSquares';
import { squareShift, warpedGray } from './squareShift';

/** A tile whose shift strays further than this from the median of its neighbours, in pixels, is a false match, not the scene. */
export const OUTLIER_DISTANCE = 2;
/** Shifts are kept to this fraction of a pixel: finer is noise, and a frame that matches exactly gets a flat mesh. */
export const SHIFT_PRECISION = 1 / 256;
/** A tile is judged against its neighbours only when at least this many of them were measured. */
const MIN_NEIGHBOURS = 2;

/** What measuring a frame against the reference's squares found. */
export interface MeshMeasure {
  /** The leftover shift after the homography, every tile filled in from its measured neighbours. */
  readonly mesh: DisplacementMesh;
  /** The share of the reference's squares found again in the frame, 1 when the reference has none: how well it lines up at all. */
  readonly agreement: number;
}

/** Per tile, a measured shift, or NaN where none was. */
interface TileShifts {
  readonly columns: number;
  readonly rows: number;
  readonly dx: Float64Array;
  readonly dy: Float64Array;
}

const measured = (shifts: TileShifts, tile: number) =>
  !Number.isNaN(shifts.dx[tile]);

/** The tiles around `tile` (itself left out) that hold a value by `has`. */
function neighbours(
  grid: { readonly columns: number; readonly rows: number },
  tile: number,
  has: (other: number) => boolean,
): number[] {
  const { columns, rows } = grid;
  const row = Math.floor(tile / columns);
  const column = tile % columns;
  const found: number[] = [];
  for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r += 1)
    for (
      let c = Math.max(0, column - 1);
      c <= Math.min(columns - 1, column + 1);
      c += 1
    ) {
      const other = r * columns + c;
      if (other !== tile && has(other)) found.push(other);
    }
  return found;
}

const toPrecision = (shift: number) =>
  Math.round(shift / SHIFT_PRECISION) * SHIFT_PRECISION;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The measured tiles less those that disagree with their neighbours' median by more than OUTLIER_DISTANCE, or have no neighbour. */
export function withoutOutliers(shifts: TileShifts): TileShifts {
  const dx = Float64Array.from(shifts.dx);
  const dy = Float64Array.from(shifts.dy);
  // An unmeasured tile stays NaN whichever way it is judged, so it needs no case of its own.
  shifts.dx.forEach((value, tile) => {
    const around = neighbours(shifts, tile, (other) => measured(shifts, other));
    const isolated = around.length === 0;
    const stray =
      around.length >= MIN_NEIGHBOURS &&
      Math.hypot(
        value - median(around.map((other) => shifts.dx[other])),
        shifts.dy[tile] - median(around.map((other) => shifts.dy[other])),
      ) > OUTLIER_DISTANCE;
    if (isolated || stray) {
      dx[tile] = NaN;
      dy[tile] = NaN;
    }
  });
  return { ...shifts, dx, dy };
}

/** Every tile given a shift: the measured ones keep theirs, the rest take the mean of their filled neighbours, ring by ring outwards. */
export function filled(shifts: TileShifts): DisplacementMesh {
  const { columns, rows } = shifts;
  const known = Uint8Array.from(shifts.dx, (value) =>
    Number.isNaN(value) ? 0 : 1,
  );
  // Nothing measured: the homography alone, with nothing to spread.
  if (!known.includes(1)) return flatMesh(columns, rows);
  // The unmeasured tiles' NaN is overwritten ring by ring below.
  const mesh = {
    columns,
    rows,
    dx: Float32Array.from(shifts.dx),
    dy: Float32Array.from(shifts.dy),
  };
  while (known.includes(0)) {
    const ring = [...known.keys()].filter((tile) => known[tile] === 0);
    const reached = ring
      .map((tile) => ({
        tile,
        from: neighbours(shifts, tile, (other) => known[other] === 1),
      }))
      .filter(({ from }) => from.length > 0);
    for (const { tile, from } of reached) {
      mesh.dx[tile] =
        from.reduce((sum, other) => sum + mesh.dx[other], 0) / from.length;
      mesh.dy[tile] =
        from.reduce((sum, other) => sum + mesh.dy[other], 0) / from.length;
    }
    for (const { tile } of reached) known[tile] = 1;
  }
  return mesh;
}

/**
 * The shift the homography left in every tile of `squares`' grid: each reference square found in `frame` seen through `homography`,
 * false matches dropped against their neighbours, and the gaps filled from around them.
 */
export function measureMesh(
  frame: GrayImage,
  homography: Homography,
  squares: ReferenceSquares,
): MeshMeasure {
  const { columns, rows, places, pixels } = squares;
  const warped = warpedGray(frame, homography);
  const shifts: TileShifts = {
    columns,
    rows,
    dx: new Float64Array(columns * rows).fill(NaN),
    dy: new Float64Array(columns * rows).fill(NaN),
  };
  const count = places.length / 3;
  let found = 0;
  for (const square of indices(count)) {
    const shift = squareShift(warped, {
      x: places[square * 3],
      y: places[square * 3 + 1],
      pixels: pixels.subarray(
        square * SQUARE * SQUARE,
        (square + 1) * SQUARE * SQUARE,
      ),
    });
    if (shift.kind === 'lost') continue;
    found += 1;
    shifts.dx[places[square * 3 + 2]] = toPrecision(shift.dx);
    shifts.dy[places[square * 3 + 2]] = toPrecision(shift.dy);
  }
  return {
    mesh: filled(withoutOutliers(shifts)),
    agreement: count === 0 ? 1 : found / count,
  };
}
