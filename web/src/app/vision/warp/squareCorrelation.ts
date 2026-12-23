import { indices } from '../indices';
import { SEARCH_RADIUS, SQUARE as SIDE } from './meshSquares';

// A local copy: an imported binding is read through the module on every use, which the inner loops cannot afford.
const SQUARE = SIDE;
const PIXELS = SQUARE * SQUARE;
/** The side of the window the square is searched in, and of its summed-area tables. */
const SPAN = SQUARE + 2 * SEARCH_RADIUS;
const TABLE = SPAN + 1;
const SQUARE_LINES = indices(SQUARE);
const SPAN_LINES = indices(SPAN);

/** The reference square, less its mean, and what the search needs of it. */
export interface Patch {
  readonly values: Float64Array;
  /** The sum of squares of the whole square. */
  readonly squares: number;
  /** Per row: the sum of the values above it, and the sum of squares from it on down. */
  readonly sumAbove: Float64Array;
  readonly squaresBelow: Float64Array;
}

/** The square of `pixels` ready to be searched for. */
export function centredPatch(pixels: Uint8Array): Patch {
  let total = 0;
  for (const value of pixels) total += value;
  const mean = total / PIXELS;
  const values = new Float64Array(PIXELS);
  const sumAbove = new Float64Array(SQUARE);
  const squaresAbove = new Float64Array(SQUARE);
  let sum = 0;
  let squares = 0;
  for (const row of SQUARE_LINES) {
    sumAbove[row] = sum;
    squaresAbove[row] = squares;
    for (const column of SQUARE_LINES) {
      const value = pixels[row * SQUARE + column] - mean;
      values[row * SQUARE + column] = value;
      sum += value;
      squares += value * value;
    }
  }
  return {
    values,
    squares,
    sumAbove,
    squaresBelow: squaresAbove.map((above) => squares - above),
  };
}

/** The window a square is searched in, with the summed-area tables of its values and of their squares: entry (row, column) sums everything above and left of it. */
interface Search {
  readonly patch: Patch;
  readonly window: Float64Array;
  readonly sums: Float64Array;
  readonly squares: Float64Array;
}

/** The search for `patch` in `window`: SPAN × SPAN values, row by row. */
export function searchOf(patch: Patch, window: Float64Array): Search {
  const sums = new Float64Array(TABLE * TABLE);
  const squares = new Float64Array(TABLE * TABLE);
  for (const row of SPAN_LINES) {
    let rowSum = 0;
    let rowSquares = 0;
    for (const column of SPAN_LINES) {
      const value = window[row * SPAN + column];
      rowSum += value;
      rowSquares += value * value;
      const at = (row + 1) * TABLE + column + 1;
      sums[at] = sums[at - TABLE] + rowSum;
      squares[at] = squares[at - TABLE] + rowSquares;
    }
  }
  return { patch, window, sums, squares };
}

/** The sum over the SQUARE columns from `left` on, rows `top` to `bottom` (exclusive), of a summed-area table. */
function boxOf(
  table: Float64Array,
  left: number,
  top: number,
  bottom: number,
): number {
  const above = top * TABLE + left;
  const below = bottom * TABLE + left;
  return (
    table[below + SQUARE] - table[below] - table[above + SQUARE] + table[above]
  );
}

/**
 * How well the square correlates with the window at (left, top); 0 as soon as the rows left could not lift it past `atLeast`
 * (by Cauchy–Schwarz they add at most the product of their norms), which settles most places within a few rows.
 */
export function correlationAt(
  search: Search,
  at: { readonly left: number; readonly top: number },
  atLeast: number,
): number {
  const { patch, window, sums, squares } = search;
  const { left, top } = at;
  const bottom = top + SQUARE;
  const mean = boxOf(sums, left, top, bottom) / PIXELS;
  const variance = boxOf(squares, left, top, bottom) - mean * mean * PIXELS;
  // A flat stretch of the frame correlates with nothing.
  if (variance <= 0) return 0;
  const scale = Math.sqrt(patch.squares * variance);
  let cross = 0;
  for (const row of SQUARE_LINES) {
    const from = top + row;
    const missing = atLeast * scale - (cross - mean * patch.sumAbove[row]);
    const rest =
      boxOf(squares, left, from, bottom) -
      2 * mean * boxOf(sums, left, from, bottom) +
      mean * mean * SQUARE * (SQUARE - row);
    if (missing > 0 && missing * missing > rest * patch.squaresBelow[row])
      return 0;
    const windowRow = from * SPAN + left;
    const patchRow = row * SQUARE;
    for (let column = 0; column < SQUARE; column += 1)
      cross += window[windowRow + column] * patch.values[patchRow + column];
  }
  return cross / scale;
}
