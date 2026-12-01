import { indices } from '../indices';
import type { GrayImage } from '../types';
import { requireInside } from './rect';

/** A reference patch whose pixels spread less than this (standard deviation, in levels) has nothing to be matched on. */
export const MIN_PATCH_SPREAD = 4;
/** A best shift that correlates less than this is a mover or an occlusion, not the static scene. */
export const MIN_CORRELATION = 0.9;
/** A reference patch whose weaker gradient direction carries less than this share of the stronger is an edge or a bar: it slides along itself. */
export const MIN_STRUCTURE_RATIO = 0.25;

/** The reference and a frame warped onto it, both the same size. */
export interface ImagePair {
  readonly reference: GrayImage;
  readonly frame: GrayImage;
}

/** The `size` square at (x, y) of the reference, searched for in the frame up to `radius` pixels away in x and y. */
export interface PatchWindow {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly radius: number;
}

export type PatchMatch =
  | {
      readonly kind: 'matched';
      /** Where the patch sits in the frame minus where it sits in the reference, to a fraction of a pixel. */
      readonly dx: number;
      readonly dy: number;
      readonly correlation: number;
    }
  /** Too little texture in the reference patch to say where it went, or texture in one direction only. */
  | { readonly kind: 'flat' }
  /** The best shift correlates too weakly, or lies on the edge of the search, so the true one may lie beyond it. */
  | { readonly kind: 'unmatched' };

interface CentredPatch {
  readonly values: Float64Array;
  readonly squares: number;
}

type Square = Pick<PatchWindow, 'x' | 'y' | 'size'>;

/** The `size` square of `image` at (x, y), less its mean. */
function centredPatch(image: GrayImage, square: Square): CentredPatch {
  const { x, y, size } = square;
  const values = Float64Array.from(
    indices(size * size),
    (at) =>
      image.data[(y + Math.floor(at / size)) * image.width + x + (at % size)],
  );
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  values.forEach((value, at) => {
    values[at] = value - mean;
  });
  return {
    values,
    squares: values.reduce((sum, value) => sum + value * value, 0),
  };
}

/** Normalised cross-correlation of `patch` with the frame's square at (x, y); 0 against a flat square. */
function correlationAt(
  frame: GrayImage,
  patch: CentredPatch,
  at: Square,
): number {
  const { x, y, size } = at;
  // Two passes rather than Σf² − (Σf)²/n: the mean comes first, so a wrong sign on the sum cannot cancel out.
  let sum = 0;
  for (const row of indices(size)) {
    const start = (y + row) * frame.width + x;
    for (const column of indices(size)) sum += frame.data[start + column];
  }
  const mean = sum / (size * size);
  let squares = 0;
  let cross = 0;
  for (const row of indices(size)) {
    const start = (y + row) * frame.width + x;
    for (const column of indices(size)) {
      const centred = frame.data[start + column] - mean;
      squares += centred * centred;
      cross += patch.values[row * size + column] * centred;
    }
  }
  return squares === 0 ? 0 : cross / Math.sqrt(patch.squares * squares);
}

/**
 * The smaller eigenvalue of the gradient structure tensor of the `size` square at (x, y) over the larger, from central differences over
 * the square's interior: 1 where the gradient points every way alike, 0 for stripes, a ramp or no gradient at all.
 */
export function structureRatio(image: GrayImage, square: Square): number {
  const { x, y, size } = square;
  const { width, data } = image;
  let xx = 0;
  let yy = 0;
  // Gradient energy along the two diagonals: their difference is four times the tensor's off-diagonal term.
  let rising = 0;
  let falling = 0;
  for (const row of indices(size - 2)) {
    for (const column of indices(size - 2)) {
      const at = (y + 1 + row) * width + x + 1 + column;
      const gradientX = data[at + 1] - data[at - 1];
      const gradientY = data[at + width] - data[at - width];
      xx += gradientX * gradientX;
      yy += gradientY * gradientY;
      rising += (gradientX + gradientY) ** 2;
      falling += (gradientX - gradientY) ** 2;
    }
  }
  const trace = xx + yy;
  const spread = Math.hypot(xx - yy, (rising - falling) / 2);
  return trace === 0 ? 0 : (trace - spread) / (trace + spread);
}

/**
 * The fraction of a pixel to add to the whole-pixel shift at (x, y): one Lucas–Kanade step, `patch` ≈ gain × (frame + gradient · δ).
 * Exactly 0 where the frame's square equals the patch.
 */
function subpixelStep(
  frame: GrayImage,
  patch: CentredPatch,
  at: Square,
): { readonly x: number; readonly y: number } {
  const { x, y, size } = at;
  const { width, data } = frame;
  const square = centredPatch(frame, at);
  const centred = square.values;
  const gain =
    centred.reduce(
      (sum, value, index) => sum + value * patch.values[index],
      0,
    ) / square.squares;
  const pixels = indices(size * size).map(
    (index) => (y + Math.floor(index / size)) * width + x + (index % size),
  );
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let towardX = 0;
  let towardY = 0;
  pixels.forEach((pixel, index) => {
    const gradientX = (data[pixel + 1] - data[pixel - 1]) / 2;
    const gradientY = (data[pixel + width] - data[pixel - width]) / 2;
    const error = patch.values[index] / gain - centred[index];
    xx += gradientX * gradientX;
    xy += gradientX * gradientY;
    yy += gradientY * gradientY;
    towardX += gradientX * error;
    towardY += gradientY * error;
  });
  // Not 0: the patch has gradient in two directions (else it is flat), and the frame's square correlates with it.
  const determinant = xx * yy - xy * xy;
  return {
    x: (yy * towardX - xy * towardY) / determinant,
    y: (xx * towardY - xy * towardX) / determinant,
  };
}

/** How far the reference's patch at `window` has moved in the frame: the best normalised cross-correlation, refined by a gradient step. */
export function patchShift(images: ImagePair, window: PatchWindow): PatchMatch {
  const { reference, frame } = images;
  const { x, y, size, radius } = window;
  requireInside(reference, { x, y, width: size, height: size });
  const reach = size + 2 * radius;
  requireInside(frame, {
    x: x - radius,
    y: y - radius,
    width: reach,
    height: reach,
  });
  const patch = centredPatch(reference, window);
  if (
    Math.sqrt(patch.squares / (size * size)) < MIN_PATCH_SPREAD ||
    structureRatio(reference, window) < MIN_STRUCTURE_RATIO
  )
    return { kind: 'flat' };

  const span = 2 * radius + 1;
  const scores = Float64Array.from(indices(span * span), (at) =>
    correlationAt(frame, patch, {
      x: x - radius + (at % span),
      y: y - radius + Math.floor(at / span),
      size,
    }),
  );
  const best = scores.indexOf(Math.max(...scores));
  const column = best % span;
  const row = Math.floor(best / span);
  const onEdge = [column, row].some((at) => at === 0 || at === span - 1);
  if (onEdge || scores[best] < MIN_CORRELATION) return { kind: 'unmatched' };
  const shift = { x: column - radius, y: row - radius };
  // Off the search's edge, so the square's neighbours, which the gradient reads, are inside the frame.
  const step = subpixelStep(frame, patch, {
    x: x + shift.x,
    y: y + shift.y,
    size,
  });
  return {
    kind: 'matched',
    dx: shift.x + step.x,
    dy: shift.y + step.y,
    correlation: scores[best],
  };
}

/** What one region of a frame says about the alignment: how far each of its textured patches moved. */
export interface RegionResidual {
  /** The distance each matched patch moved, in pixels. */
  readonly distances: readonly number[];
  /** How many patches had texture enough to be matched; the rest were flat. */
  readonly textured: number;
}

/** Every `size` square of the pair, at least `radius` from the edge, matched: the residual a global alignment left in this region. */
export function regionResidual(
  images: ImagePair,
  patch: { readonly size: number; readonly radius: number },
): RegionResidual {
  const { reference, frame } = images;
  if (reference.width !== frame.width || reference.height !== frame.height)
    throw new RangeError('The reference and the frame must be the same size.');
  const { size, radius } = patch;
  const offsets = (extent: number) =>
    indices(Math.max(0, extent - 2 * radius - size + 1), size).map(
      (offset) => offset + radius,
    );
  const matches = offsets(reference.height).flatMap((y) =>
    offsets(reference.width).map((x) =>
      patchShift(images, { x, y, size, radius }),
    ),
  );
  return {
    distances: matches.flatMap((match) =>
      match.kind === 'matched' ? [Math.hypot(match.dx, match.dy)] : [],
    ),
    textured: matches.filter((match) => match.kind !== 'flat').length,
  };
}
