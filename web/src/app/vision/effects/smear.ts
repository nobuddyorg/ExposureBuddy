import type { GrayImage, Point, RgbaImage, Size } from '../types';

const CHANNELS = 3;
const RGBA = 4;
const OPAQUE = 255;

/** Copies of a pixel along its path: past this a longer path is covered more thinly, not with more cost. */
export const MAX_STAMPS = 600;

/** What the smeared movers of several frames add up to: premultiplied colour (levels × coverage) and coverage (0–1), per pixel. */
export interface SmearSum {
  readonly width: number;
  readonly height: number;
  readonly colour: Float32Array;
  readonly coverage: Float32Array;
}

/** Where a mover goes while the shutter is open: from where it is by `dx`, `dy` pixels, or that far around where it is. */
export interface Path {
  readonly dx: number;
  readonly dy: number;
  readonly centred: boolean;
}

export function emptySmearSum(size: Size): SmearSum {
  const pixels = size.width * size.height;
  return {
    ...size,
    colour: new Float32Array(pixels * CHANNELS),
    coverage: new Float32Array(pixels),
  };
}

/** A mover to smear: the part of `frame` under `weight` (0 is none, 255 is all of it), whose first pixel lies at `origin`. */
export interface Mover {
  readonly frame: RgbaImage;
  readonly weight: GrayImage;
  readonly origin: Point;
}

/** Adds `mover` to `sum`, spread evenly along `path`: a streak, as a long exposure would have drawn it, the weight as its opacity. */
export function addSmear(sum: SmearSum, mover: Mover, path: Path): void {
  const stamps = Math.min(
    MAX_STAMPS,
    Math.max(1, Math.ceil(Math.hypot(path.dx, path.dy)) + 1),
  );
  const start = path.centred ? -0.5 : 0;
  for (let stamp = 0; stamp < stamps; stamp += 1) {
    const along = stamps === 1 ? 0 : stamp / (stamps - 1) + start;
    const offset = {
      x: Math.round(along * path.dx),
      y: Math.round(along * path.dy),
    };
    addStamp(sum, mover, { offset, share: 1 / stamps });
  }
}

/** Adds `share` of the mover, moved by `offset`; what falls outside `sum` is dropped. */
function addStamp(
  sum: SmearSum,
  { frame, weight, origin }: Mover,
  stamp: { readonly offset: Point; readonly share: number },
): void {
  const { offset, share } = stamp;
  const left = origin.x + offset.x;
  const top = origin.y + offset.y;
  const firstColumn = Math.max(0, -left);
  const lastColumn = Math.min(weight.width, sum.width - left);
  const lastRow = Math.min(weight.height, sum.height - top);
  for (let row = Math.max(0, -top); row < lastRow; row += 1) {
    const weightRow = row * weight.width;
    const sourceRow = (origin.y + row) * sum.width + origin.x;
    const targetRow = (top + row) * sum.width + left;
    for (let column = firstColumn; column < lastColumn; column += 1) {
      const value = weight.data[weightRow + column];
      if (value === 0) continue;
      const covered = value / OPAQUE;
      const source = (sourceRow + column) * RGBA;
      const target = targetRow + column;
      sum.coverage[target] += covered * share;
      for (let channel = 0; channel < CHANNELS; channel += 1)
        sum.colour[target * CHANNELS + channel] +=
          frame.data[source + channel] * covered * share;
    }
  }
}
