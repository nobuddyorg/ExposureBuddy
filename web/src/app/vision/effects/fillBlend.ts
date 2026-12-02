import { indices } from '../indices';
import type { GrayImage, RgbaImage } from '../types';
import { bilinearTaps, sampleBilinear } from './bilinear';
import type { FillTile } from './fillTiles';

const HALF = 128;
const RGBA = 4;
const CHANNELS = [0, 1, 2];
/** The eight neighbours a two-pass chessboard distance looks back at, then forward at: those already visited in each pass. */
const BEHIND = [
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const;
const AHEAD = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
] as const;

/**
 * How much of the model's colour each pixel takes: 0 off the hole (mask < 128), and on it its chessboard distance from the nearest
 * pixel off the hole over `feather` + 1, at most 1. The picture's border is no edge: a hole that fills the picture takes 1 everywhere.
 */
export function featherWeights(
  holes: GrayImage,
  feather: number,
): Float32Array {
  const { width, height } = holes;
  // Padded by one pixel of hole all round, so every neighbour exists and the border counts as hole.
  const stride = width + 2;
  const padded = (x: number, y: number) => (y + 1) * stride + x + 1;
  const distance = new Float32Array(stride * (height + 2)).fill(
    Number.POSITIVE_INFINITY,
  );
  for (const y of indices(height))
    for (const x of indices(width))
      if (holes.data[y * width + x] < HALF) distance[padded(x, y)] = 0;
  const pass = (
    rows: readonly number[],
    columns: readonly number[],
    steps: typeof BEHIND | typeof AHEAD,
  ) => {
    for (const y of rows)
      for (const x of columns) {
        const at = padded(x, y);
        for (const [dx, dy] of steps)
          distance[at] = Math.min(
            distance[at],
            distance[at + dy * stride + dx] + 1,
          );
      }
  };
  pass(indices(height), indices(width), BEHIND);
  pass(indices(height).reverse(), indices(width).reverse(), AHEAD);
  return Float32Array.from(indices(width * height), (pixel) =>
    Math.min(
      1,
      distance[padded(pixel % width, Math.floor(pixel / width))] /
        (feather + 1),
    ),
  );
}

/** One pass of the model over a tile: its output (planar RGB in 0–255, `side`²) and where it goes. */
export interface ModelPass {
  readonly tile: FillTile;
  readonly output: Float32Array;
  readonly side: number;
}

/**
 * Writes `pass` into `image` at the pixels of its cell still to fill (`pending` ≥ 128): the output stretched bilinearly onto the
 * crop, mixed by `weights` with the colour there, and marks them filled. No other pixel changes, in the image or in `pending`.
 */
export function blendFill(
  image: RgbaImage,
  pass: ModelPass,
  hole: { readonly pending: GrayImage; readonly weights: Float32Array },
): void {
  const { tile, output, side } = pass;
  const { crop, cell } = tile;
  const plane = side * side;
  const columns = bilinearTaps(crop.width, side);
  const rows = bilinearTaps(crop.height, side);
  for (const y of indices(cell.height).map((row) => cell.y + row)) {
    const row = rows[y - crop.y];
    for (const x of indices(cell.width).map((column) => cell.x + column)) {
      const pixel = y * image.width + x;
      if (hole.pending.data[pixel] < HALF) continue;
      const weight = hole.weights[pixel];
      for (const channel of CHANNELS) {
        const filled = sampleBilinear(
          (sourceRow, sourceColumn) =>
            output[channel * plane + sourceRow * side + sourceColumn],
          row,
          columns[x - crop.x],
        );
        const at = pixel * RGBA + channel;
        image.data[at] = weight * filled + (1 - weight) * image.data[at];
      }
      hole.pending.data[pixel] = 0;
    }
  }
}
