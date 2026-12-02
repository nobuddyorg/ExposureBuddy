import { indices } from '../indices';
import type { GrayImage, Size } from '../types';

/** The side of the squares the leftover shift is measured on, in working pixels. */
export const SQUARE = 48;
/** How far a square is searched for around its place, in working pixels: beyond it a frame is not aligned but lost. */
export const SEARCH_RADIUS = 8;
/** At most this many tiles along the long and the short edge; tiles never get narrower than TILE_MIN pixels. */
export const MAX_LONG_TILES = 48;
export const MAX_SHORT_TILES = 36;
export const TILE_MIN = 64;
/** A square whose pixels spread less than this (standard deviation, levels) has nothing to be matched on. */
const MIN_SPREAD = 4;
/** A square whose weaker gradient direction carries less than this share of the stronger is an edge: it slides along itself. */
const MIN_STRUCTURE = 0.25;
/** Candidate squares in a tile lie this far apart; the most textured one is kept. */
const CANDIDATE_STEP = 16;

/** The reference's squares, at most one per tile, each with its pixels: all an align worker needs of the reference to measure a frame. */
export interface ReferenceSquares {
  /** The grid of tiles, over the working size. */
  readonly columns: number;
  readonly rows: number;
  /** Per square: its left, its top and its tile (row by row). */
  readonly places: Int32Array;
  /** Per square, its SQUARE × SQUARE grey pixels, row by row. */
  readonly pixels: Uint8Array;
}

/** How many tiles a side of `extent` pixels is cut into: as many as fit at TILE_MIN, at most `most`, at least one. */
function tilesAlong(extent: number, most: number): number {
  return Math.max(1, Math.min(most, Math.floor(extent / TILE_MIN)));
}

/** The tile grid over an image of `size`: more tiles along the longer edge. */
export function meshGrid(size: Size): {
  readonly columns: number;
  readonly rows: number;
} {
  const landscape = size.width >= size.height;
  return {
    columns: tilesAlong(
      size.width,
      landscape ? MAX_LONG_TILES : MAX_SHORT_TILES,
    ),
    rows: tilesAlong(size.height, landscape ? MAX_SHORT_TILES : MAX_LONG_TILES),
  };
}

/**
 * How well the square at (x, y) can be told from its own shifts: the smaller eigenvalue of its gradient structure tensor per pixel,
 * or 0 when it is too flat or textured in one direction only.
 */
export function squareTexture(
  image: GrayImage,
  at: { readonly x: number; readonly y: number },
): number {
  const { width, data } = image;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  let sum = 0;
  let squares = 0;
  // Central differences, so only the square's interior has both neighbours inside it.
  for (let row = 1; row < SQUARE - 1; row += 1) {
    for (let column = 1; column < SQUARE - 1; column += 1) {
      const pixel = (at.y + row) * width + at.x + column;
      const gradientX = data[pixel + 1] - data[pixel - 1];
      const gradientY = data[pixel + width] - data[pixel - width];
      xx += gradientX * gradientX;
      yy += gradientY * gradientY;
      xy += gradientX * gradientY;
      sum += data[pixel];
      squares += data[pixel] * data[pixel];
    }
  }
  const count = (SQUARE - 2) * (SQUARE - 2);
  // The variance times count², in integers, so a flat square is exactly 0.
  const spread = squares * count - sum * sum;
  const gap = Math.hypot(xx - yy, 2 * xy);
  const smaller = (xx + yy - gap) / 2;
  const larger = (xx + yy + gap) / 2;
  if (spread < (MIN_SPREAD * count) ** 2 || smaller < MIN_STRUCTURE * larger)
    return 0;
  return smaller / count;
}

/** The starts of candidate squares from `start` to `end` (exclusive) of a tile, kept `margin` inside an `extent`-long side. */
function candidateStarts(
  tile: { readonly start: number; readonly end: number },
  extent: number,
): number[] {
  const margin = SEARCH_RADIUS + 2;
  const first = Math.max(tile.start, margin);
  const last = Math.min(tile.end, extent - margin) - SQUARE;
  // A tile too short for one square gives a negative count, which lists none.
  return indices(last - first + 1, CANDIDATE_STEP).map(
    (offset) => first + offset,
  );
}

/** The candidate square of `reference` at (x of `xs`, y of `ys`) with the most texture, of texture 0 when none has any. */
function mostTextured(
  reference: GrayImage,
  starts: { readonly xs: readonly number[]; readonly ys: readonly number[] },
): { readonly x: number; readonly y: number; readonly texture: number } {
  let best = { x: 0, y: 0, texture: 0 };
  for (const y of starts.ys)
    for (const x of starts.xs) {
      const texture = squareTexture(reference, { x, y });
      if (texture > best.texture) best = { x, y, texture };
    }
  return best;
}

/** The SQUARE × SQUARE pixels of `reference` at every place, one square after another. */
function pixelsAt(reference: GrayImage, places: Int32Array): Uint8Array {
  const pixels = new Uint8Array((places.length / 3) * SQUARE * SQUARE);
  for (let square = 0; square < places.length / 3; square += 1)
    for (let row = 0; row < SQUARE; row += 1) {
      const start =
        (places[square * 3 + 1] + row) * reference.width + places[square * 3];
      pixels.set(
        reference.data.subarray(start, start + SQUARE),
        (square * SQUARE + row) * SQUARE,
      );
    }
  return pixels;
}

/** The most textured square of every tile of `reference` that has one, with its pixels; tiles of sky, wall or haze have none. */
export function chooseSquares(reference: GrayImage): ReferenceSquares {
  const { columns, rows } = meshGrid(reference);
  const tileStarts = (index: number, count: number, extent: number) =>
    candidateStarts(
      {
        start: Math.floor((index * extent) / count),
        end: Math.floor(((index + 1) * extent) / count),
      },
      extent,
    );
  const chosen: number[] = [];
  for (const row of indices(rows)) {
    const ys = tileStarts(row, rows, reference.height);
    for (const column of indices(columns)) {
      const xs = tileStarts(column, columns, reference.width);
      const best = mostTextured(reference, { xs, ys });
      if (best.texture > 0) chosen.push(best.x, best.y, row * columns + column);
    }
  }
  const places = Int32Array.from(chosen);
  return { columns, rows, places, pixels: pixelsAt(reference, places) };
}
