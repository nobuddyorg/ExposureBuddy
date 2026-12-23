import { invertHomography } from '../geometry/homography';
import { createBandedRows, rowOf } from '../image/banded';
import { indices } from '../indices';
import { flatMesh, isFlat, meshRows, type DisplacementMesh } from './mesh';
import type {
  AlignedFrame,
  Homography,
  RgbaImage,
  RowRange,
  Size,
} from '../types';

const RGBA = 4;
const TAPS = 4;
const RGB = 3;

/** A cubic sampling kernel of the Mitchell–Netravali family: B softens, C sharpens; (0, ½) is Catmull-Rom. */
export interface WarpKernel {
  readonly b: number;
  readonly c: number;
}

/** Catmull-Rom: keeps the most detail of a resampled frame, and the noise with it; for frames that have little. */
export const SHARP_KERNEL: WarpKernel = { b: 0, c: 0.5 };
/** Mitchell–Netravali: about as soft as bilinear on average, without its blocky steps; for noisy frames. */
export const SOFT_KERNEL: WarpKernel = { b: 1 / 3, c: 1 / 3 };

/** Noise (Immerkaer sigma, 8-bit levels) up to which a frame is sharp enough for the sharp kernel to pay off. */
export const SHARP_KERNEL_MAX_NOISE = 3;

/** The kernel a frame of this `noise` level is resampled with: sharp where there is little noise to keep, soft where there is a lot. */
export function kernelForNoise(noise: number): WarpKernel {
  return noise <= SHARP_KERNEL_MAX_NOISE ? SHARP_KERNEL : SOFT_KERNEL;
}

/** A kernel as its two cubic pieces, highest power first: up to one sample away (no linear term), and from one to two. */
interface CubicPieces {
  readonly near: readonly [number, number, number];
  readonly far: readonly [number, number, number, number];
}

/** `kernel` worked out once for a whole warp. */
export function cubicPieces({ b, c }: WarpKernel): CubicPieces {
  return {
    near: [12 - 9 * b - 6 * c, -18 + 12 * b + 6 * c, 6 - 2 * b],
    far: [-b - 6 * c, 6 * b + 30 * c, -12 * b - 48 * c, 8 * b + 24 * c],
  };
}

/** The kernel at `d` samples from its centre, `d` never negative. */
function cubic(d: number, { near, far }: CubicPieces): number {
  if (d < 1) return (near[0] * d * d * d + near[1] * d * d + near[2]) / 6;
  if (d < 2)
    return (far[0] * d * d * d + far[1] * d * d + far[2] * d + far[3]) / 6;
  return 0;
}

/** The four weights for the samples at -1, 0, 1 and 2 around a point `fraction` (0–1) past sample 0; they sum to 1. */
export function cubicWeights(
  fraction: number,
  weights: Float64Array,
  pieces: CubicPieces,
): void {
  weights[0] = cubic(1 + fraction, pieces);
  weights[1] = cubic(fraction, pieces);
  weights[2] = cubic(1 - fraction, pieces);
  weights[3] = cubic(2 - fraction, pieces);
}

interface Sampler {
  readonly source: RgbaImage;
  readonly pieces: CubicPieces;
  // Scratch for one sample: the weights along each axis.
  readonly weightsX: Float64Array;
  readonly weightsY: Float64Array;
}

/** `index` held inside [0, last]. */
const held = (index: number, last: number) =>
  Math.min(Math.max(index, 0), last);

/** Writes the RGB at (`sourceX`, `sourceY`), a point inside the source, into `row` from `output` on: a 4 × 4 neighbourhood, taps clamped to the image. */
function resample(
  row: Uint8ClampedArray,
  output: number,
  sampler: Sampler,
  sourceX: number,
  sourceY: number,
): void {
  const { source, pieces, weightsX, weightsY } = sampler;
  const { width, height, data } = source;
  // Never negative, so cutting the fraction off is the floor.
  const x0 = sourceX | 0;
  const y0 = sourceY | 0;
  cubicWeights(sourceX - x0, weightsX, pieces);
  cubicWeights(sourceY - y0, weightsY, pieces);
  const stride = width * RGBA;
  // The columns' byte offsets and weights are the same for all four rows, so they are read once.
  const column0 = Math.max(x0 - 1, 0) * RGBA;
  const column1 = x0 * RGBA;
  const column2 = Math.min(x0 + 1, width - 1) * RGBA;
  const column3 = Math.min(x0 + 2, width - 1) * RGBA;
  const weight0 = weightsX[0];
  const weight1 = weightsX[1];
  const weight2 = weightsX[2];
  const weight3 = weightsX[3];
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let tap = 0; tap < TAPS; tap += 1) {
    const start = held(y0 + tap - 1, height - 1) * stride;
    const at0 = start + column0;
    const at1 = start + column1;
    const at2 = start + column2;
    const at3 = start + column3;
    const down = weightsY[tap];
    red +=
      down *
      (weight0 * data[at0] +
        weight1 * data[at1] +
        weight2 * data[at2] +
        weight3 * data[at3]);
    green +=
      down *
      (weight0 * data[at0 + 1] +
        weight1 * data[at1 + 1] +
        weight2 * data[at2 + 1] +
        weight3 * data[at3 + 1]);
    blue +=
      down *
      (weight0 * data[at0 + 2] +
        weight1 * data[at1 + 2] +
        weight2 * data[at2 + 2] +
        weight3 * data[at3 + 2]);
  }
  // The row clamps to 0–255: the cubic overshoots at a hard edge.
  row[output] = red;
  row[output + 1] = green;
  row[output + 2] = blue;
}

/** The frame to warp into; with `rows`, only those rows are computed and only their bands allocated, the rest left empty and uncovered. */
export interface WarpTarget extends Size {
  readonly rows?: RowRange;
}

/** How a frame is laid onto the reference: the homography (frame → reference, working size), the mesh of what it left, and the kernel. */
export interface Placement {
  readonly homography: Homography;
  readonly mesh: DisplacementMesh;
  readonly kernel: WarpKernel;
}

/** Fills the source coordinates of every column of row `y`; NaN where the point lies behind the camera. */
type RowLocator = (
  y: number,
  sourceXs: Float64Array,
  sourceYs: Float64Array,
) => void;

// The homography alone: homogeneous coordinates of (0, y), advanced by one column per step.
function homographyRows(inverse: Homography, width: number): RowLocator {
  const [stepX, , , stepY, , , stepW] = inverse;
  const columns = indices(width);
  return (y, sourceXs, sourceYs) => {
    let homogeneousX = inverse[1] * y + inverse[2];
    let homogeneousY = inverse[4] * y + inverse[5];
    let homogeneousW = inverse[7] * y + inverse[8];
    for (const x of columns) {
      // w ≤ 0 is behind the camera; w = 0 yields NaN by itself.
      const ahead = homogeneousW > 0;
      sourceXs[x] = ahead ? homogeneousX / homogeneousW : NaN;
      sourceYs[x] = homogeneousY / homogeneousW;
      homogeneousX += stepX;
      homogeneousY += stepY;
      homogeneousW += stepW;
    }
  };
}

// Each reference pixel moved by the mesh first, then through the homography.
function meshedRows(
  inverse: Homography,
  mesh: DisplacementMesh,
  size: Size,
): RowLocator {
  const columns = indices(size.width);
  const shiftRow = meshRows(mesh, size);
  const shifts = {
    dx: new Float32Array(size.width),
    dy: new Float32Array(size.width),
  };
  return (y, sourceXs, sourceYs) => {
    shiftRow(y, shifts);
    for (const x of columns) {
      const pointX = x + shifts.dx[x];
      const pointY = y + shifts.dy[x];
      const w = inverse[6] * pointX + inverse[7] * pointY + inverse[8];
      sourceXs[x] =
        w > 0
          ? (inverse[0] * pointX + inverse[1] * pointY + inverse[2]) / w
          : NaN;
      sourceYs[x] =
        (inverse[3] * pointX + inverse[4] * pointY + inverse[5]) / w;
    }
  };
}

/**
 * Returns `source` inverse-warped (bicubic: bilinear softens every resampled frame, to a third of its detail on a photo) through `homography` (source → target) into a `target`-sized RGB frame and the columns each row covers;
 * throws when the homography is singular.
 */
export function warpRgba(
  source: RgbaImage,
  homography: Homography,
  target: WarpTarget,
  kernel: WarpKernel = SHARP_KERNEL,
): AlignedFrame {
  return warpPlaced(source, { homography, mesh: flatMesh(), kernel }, target);
}

/** `warpRgba` with the mesh's leftover shifts on top of the homography; a flat mesh warps exactly as the homography alone. */
export function warpPlaced(
  source: RgbaImage,
  placement: Placement,
  target: WarpTarget,
): AlignedFrame {
  const { homography, mesh, kernel } = placement;
  const inverse = invertHomography(homography);
  if (inverse === null) {
    throw new Error('warpRgba: the homography is singular');
  }
  const { width, height, rows = { start: 0, end: height } } = target;
  const image = createBandedRows(target, rows);
  const start = new Int32Array(height).fill(width);
  const end = new Int32Array(height);
  const sourceXs = new Float64Array(width);
  const sourceYs = new Float64Array(width);
  const sampler: Sampler = {
    source,
    pieces: cubicPieces(kernel),
    weightsX: new Float64Array(TAPS),
    weightsY: new Float64Array(TAPS),
  };
  const maxX = source.width - 1;
  const maxY = source.height - 1;
  const locate = isFlat(mesh)
    ? homographyRows(inverse, width)
    : meshedRows(inverse, mesh, target);
  const columns = indices(width);
  for (let y = rows.start; y < rows.end; y += 1) {
    locate(y, sourceXs, sourceYs);
    let first = width;
    let last = -1;
    for (const x of columns) {
      // NaN, behind the camera, fails every range check.
      const covered =
        sourceXs[x] >= 0 &&
        sourceXs[x] <= maxX &&
        sourceYs[x] >= 0 &&
        sourceYs[x] <= maxY;
      if (!covered) continue;
      first = Math.min(first, x);
      last = x;
    }
    // The source rectangle maps to a convex region, so a row covers one run; clamping only matters at rounding noise on its rim.
    start[y] = first;
    end[y] = last + 1;
    const row = rowOf(image, y);
    for (let x = first; x <= last; x += 1) {
      const sourceX = Math.min(Math.max(sourceXs[x], 0), maxX);
      const sourceY = Math.min(Math.max(sourceYs[x], 0), maxY);
      resample(row, x * RGB, sampler, sourceX, sourceY);
    }
  }
  return { image, spans: { start, end } };
}
