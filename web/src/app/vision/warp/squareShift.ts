import { invertHomography } from '../geometry/homography';
import { indices } from '../indices';
import type { GrayImage, Homography } from '../types';
import { SEARCH_RADIUS as RADIUS, SQUARE as SIDE } from './meshSquares';

/** A best shift that correlates less than this is a mover or an occlusion, not the static scene. */
const MIN_CORRELATION = 0.9;
/** Lucas–Kanade steps after the whole-pixel search; each samples the frame afresh at the shift so far. */
const SUBPIXEL_STEPS = 3;
/** A step smaller than this, in pixels, ends the refinement early. */
const SETTLED_STEP = 0.01;
// Local copies: an imported binding is read through the module on every use, which the search's inner loop cannot afford.
const SQUARE = SIDE;
const SEARCH_RADIUS = RADIUS;
const PIXELS = SQUARE * SQUARE;
/** The side of the window the square is searched in. */
const SPAN = SQUARE + 2 * SEARCH_RADIUS;
const SQUARE_LINES = indices(SQUARE);
const SHIFTS = indices(2 * SEARCH_RADIUS + 1);

/** The frame as the homography lays it over the reference: its grey value at any reference point, bilinearly, clamped to the frame. */
export type WarpedGray = (x: number, y: number) => number;

/** `frame` seen through `homography` (frame → reference); throws when it is singular. */
export function warpedGray(
  frame: GrayImage,
  homography: Homography,
): WarpedGray {
  const inverse = invertHomography(homography);
  if (inverse === null)
    throw new Error('warpedGray: the homography is singular');
  const { width, height, data } = frame;
  return (x, y) => {
    const w = inverse[6] * x + inverse[7] * y + inverse[8];
    const sourceX = (inverse[0] * x + inverse[1] * y + inverse[2]) / w;
    const sourceY = (inverse[3] * x + inverse[4] * y + inverse[5]) / w;
    // One pixel short of the far edges, so the four taps stay inside; beyond the frame the edge value holds.
    const left = Math.min(Math.max(Math.floor(sourceX), 0), width - 2);
    const top = Math.min(Math.max(Math.floor(sourceY), 0), height - 2);
    const across = Math.min(Math.max(sourceX - left, 0), 1);
    const down = Math.min(Math.max(sourceY - top, 0), 1);
    const at = top * width + left;
    const upper = data[at] + (data[at + 1] - data[at]) * across;
    const lower =
      data[at + width] + (data[at + width + 1] - data[at + width]) * across;
    return upper + (lower - upper) * down;
  };
}

export type SquareShift =
  | {
      readonly kind: 'matched';
      /** Where the square sits in the warped frame minus where it sits in the reference. */
      readonly dx: number;
      readonly dy: number;
    }
  /** No shift within the search correlates well enough, or the best lies on its edge: a mover, or a frame that is not aligned. */
  | { readonly kind: 'lost' };

const LOST: SquareShift = { kind: 'lost' };

/** The reference square, less its mean, and what the search needs of it. */
interface Patch {
  readonly values: Float64Array;
  /** The sum of squares of the whole square. */
  readonly squares: number;
  /** Per row: the sum of the values above it, and the sum of squares from it on down. */
  readonly sumAbove: Float64Array;
  readonly squaresBelow: Float64Array;
}

function centred(pixels: Uint8Array): Patch {
  let total = 0;
  for (const value of pixels) total += value;
  const mean = total / PIXELS;
  const values = new Float64Array(PIXELS);
  const sumAbove = new Float64Array(SQUARE + 1);
  const squaresAbove = new Float64Array(SQUARE + 1);
  let sum = 0;
  let squares = 0;
  for (const row of SQUARE_LINES) {
    for (const column of SQUARE_LINES) {
      const value = pixels[row * SQUARE + column] - mean;
      values[row * SQUARE + column] = value;
      sum += value;
      squares += value * value;
    }
    sumAbove[row + 1] = sum;
    squaresAbove[row + 1] = squares;
  }
  return {
    values,
    squares,
    sumAbove,
    squaresBelow: squaresAbove.map((above) => squares - above),
  };
}

/** The frame's values at `side` × `side` reference points from `from` on, a pixel apart, row by row. */
function sampled(
  frame: WarpedGray,
  from: { readonly x: number; readonly y: number },
  lines: readonly number[],
): Float64Array {
  const side = lines.length;
  const values = new Float64Array(side * side);
  for (const row of lines)
    for (const column of lines)
      values[row * side + column] = frame(from.x + column, from.y + row);
  return values;
}

const TABLE = SPAN + 1;
const SPAN_LINES = indices(SPAN);

/** Summed-area tables of the window's values and of their squares: entry (row, column) sums everything above and left of it. */
function summed(window: Float64Array): {
  readonly sums: Float64Array;
  readonly squares: Float64Array;
} {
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
  return { sums, squares };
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

/** The window a square is searched in, with the tables that give the mean and the spread of any part of it. */
interface Search {
  readonly patch: Patch;
  readonly window: Float64Array;
  readonly sums: Float64Array;
  readonly squares: Float64Array;
}

/**
 * How well the square correlates with the window at (left, top); 0 as soon as the rows left could not lift it past `atLeast`
 * (by Cauchy–Schwarz they add at most the product of their norms), which settles most places within a few rows.
 */
function correlationAt(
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

/** The whole-pixel shift within ±SEARCH_RADIUS that correlates best with the square and at least MIN_CORRELATION, if there is one. */
function bestWholeShift(
  window: Float64Array,
  patch: Patch,
): { readonly x: number; readonly y: number; readonly correlation: number } {
  const search = { patch, window, ...summed(window) };
  let best = { x: 0, y: 0, correlation: 0 };
  for (const top of SHIFTS)
    for (const left of SHIFTS) {
      const correlation = correlationAt(
        search,
        { left, top },
        Math.max(best.correlation, MIN_CORRELATION),
      );
      if (correlation > best.correlation)
        best = { x: left - SEARCH_RADIUS, y: top - SEARCH_RADIUS, correlation };
    }
  return best;
}

/** A step in pixels; NaN when there is none to take, which the search's bound then rejects. */
interface Step {
  readonly dx: number;
  readonly dy: number;
}

/** The square with a rim of one pixel around it, and where the square's own pixels lie in that. */
const RIMMED_LINES = indices(SQUARE + 2);
const INNER = Int32Array.from(
  { length: PIXELS },
  (_, index) =>
    (Math.floor(index / SQUARE) + 1) * (SQUARE + 2) + (index % SQUARE) + 1,
);

const NO_STEP: Step = { dx: NaN, dy: NaN };

/**
 * One Lucas–Kanade step at `shift`: patch ≈ gain × (frame + gradient · step), the gain taking up exposure. None when the frame's
 * square there is flat or runs against the patch.
 */
function subpixelStep(
  frame: WarpedGray,
  patch: { readonly values: Float64Array },
  at: { readonly x: number; readonly y: number },
): Step {
  const stride = RIMMED_LINES.length;
  const values = sampled(frame, { x: at.x - 1, y: at.y - 1 }, RIMMED_LINES);
  let mean = 0;
  for (const pixel of INNER) mean += values[pixel];
  mean /= PIXELS;
  let cross = 0;
  let own = 0;
  for (let index = 0; index < PIXELS; index += 1) {
    const value = values[INNER[index]] - mean;
    cross += value * patch.values[index];
    own += value * value;
  }
  // A frame square that does not rise and fall with the patch (or is flat) gives no gain to divide by.
  if (cross <= 0) return NO_STEP;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let towardX = 0;
  let towardY = 0;
  for (let index = 0; index < PIXELS; index += 1) {
    const pixel = INNER[index];
    const gradientX = (values[pixel + 1] - values[pixel - 1]) / 2;
    const gradientY = (values[pixel + stride] - values[pixel - stride]) / 2;
    const error = (patch.values[index] * own) / cross - (values[pixel] - mean);
    xx += gradientX * gradientX;
    xy += gradientX * gradientY;
    yy += gradientY * gradientY;
    towardX += gradientX * error;
    towardY += gradientY * error;
  }
  // Gradient in one direction only makes this 0 and the step NaN, which the search's bound then rejects.
  const determinant = xx * yy - xy * xy;
  return {
    dx: (yy * towardX - xy * towardY) / determinant,
    dy: (xx * towardY - xy * towardX) / determinant,
  };
}

/**
 * How far the reference square `pixels` at (x, y) has moved in the warped frame: the best normalised cross-correlation within
 * ±SEARCH_RADIUS, then Lucas–Kanade steps to a fraction of a pixel.
 */
export function squareShift(
  frame: WarpedGray,
  square: {
    readonly x: number;
    readonly y: number;
    readonly pixels: Uint8Array;
  },
): SquareShift {
  const patch = centred(square.pixels);
  const window = sampled(
    frame,
    { x: square.x - SEARCH_RADIUS, y: square.y - SEARCH_RADIUS },
    SPAN_LINES,
  );
  const whole = bestWholeShift(window, patch);
  if (
    whole.correlation < MIN_CORRELATION ||
    Math.max(Math.abs(whole.x), Math.abs(whole.y)) === SEARCH_RADIUS
  )
    return LOST;
  let dx = whole.x;
  let dy = whole.y;
  for (let step = 0; step < SUBPIXEL_STEPS; step += 1) {
    const next = subpixelStep(frame, patch, {
      x: square.x + dx,
      y: square.y + dy,
    });
    dx += next.dx;
    dy += next.dy;
    if (Math.hypot(next.dx, next.dy) < SETTLED_STEP) break;
  }
  // The steps may walk off a false peak, or to NaN where one found none; past the search they no longer describe the square.
  const reach = Math.max(Math.abs(dx), Math.abs(dy));
  if (Number.isNaN(reach) || reach > SEARCH_RADIUS) return LOST;
  return { kind: 'matched', dx, dy };
}
