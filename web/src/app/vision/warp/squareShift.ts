import { invertHomography } from '../geometry/homography';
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

/** The reference square, less its mean, and its sum of squares. */
function centred(pixels: Uint8Array): {
  readonly values: Float64Array;
  readonly squares: number;
} {
  const mean = pixels.reduce((sum, value) => sum + value, 0) / PIXELS;
  const values = Float64Array.from(pixels, (value) => value - mean);
  return {
    values,
    squares: values.reduce((sum, value) => sum + value * value, 0),
  };
}

/** The whole-pixel shift within ±SEARCH_RADIUS that correlates best with the square, and that correlation. */
function bestWholeShift(
  window: Float64Array,
  patch: { readonly values: Float64Array; readonly squares: number },
): { readonly x: number; readonly y: number; readonly correlation: number } {
  const span = SQUARE + 2 * SEARCH_RADIUS;
  let best = { x: 0, y: 0, correlation: -1 };
  for (let y = 0; y <= 2 * SEARCH_RADIUS; y += 1)
    for (let x = 0; x <= 2 * SEARCH_RADIUS; x += 1) {
      let sum = 0;
      let squares = 0;
      let cross = 0;
      for (let row = 0; row < SQUARE; row += 1) {
        const start = (y + row) * span + x;
        for (let column = 0; column < SQUARE; column += 1) {
          const value = window[start + column];
          sum += value;
          squares += value * value;
          cross += value * patch.values[row * SQUARE + column];
        }
      }
      const variance = squares - (sum * sum) / PIXELS;
      // A flat stretch of the frame correlates with nothing.
      const correlation =
        variance > 0 ? cross / Math.sqrt(patch.squares * variance) : 0;
      if (correlation > best.correlation)
        best = { x: x - SEARCH_RADIUS, y: y - SEARCH_RADIUS, correlation };
    }
  return best;
}

/** A step in pixels; NaN when there is none to take, which the search's bound then rejects. */
interface Step {
  readonly dx: number;
  readonly dy: number;
}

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
  const stride = SQUARE + 2;
  const values = Float64Array.from({ length: stride * stride }, (_, index) =>
    frame(at.x - 1 + (index % stride), at.y - 1 + Math.floor(index / stride)),
  );
  const inner = (index: number) =>
    (Math.floor(index / SQUARE) + 1) * stride + (index % SQUARE) + 1;
  let mean = 0;
  for (let index = 0; index < PIXELS; index += 1) mean += values[inner(index)];
  mean /= PIXELS;
  let cross = 0;
  let own = 0;
  for (let index = 0; index < PIXELS; index += 1) {
    const value = values[inner(index)] - mean;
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
    const pixel = inner(index);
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
  const span = SQUARE + 2 * SEARCH_RADIUS;
  const window = Float64Array.from({ length: span * span }, (_, index) =>
    frame(
      square.x - SEARCH_RADIUS + (index % span),
      square.y - SEARCH_RADIUS + Math.floor(index / span),
    ),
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
