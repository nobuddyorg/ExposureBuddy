import { indices } from '../indices';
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
  const { frame, weight, origin } = mover;
  const stamps = stampsAlong(path);
  const share = 1 / stamps.length;
  weight.data.forEach((value, pixel) => {
    if (value === 0) return;
    const x = origin.x + (pixel % weight.width);
    const y = origin.y + Math.floor(pixel / weight.width);
    const source = (y * frame.width + x) * RGBA;
    const covered = value / OPAQUE;
    const coverage = covered * share;
    const red = frame.data[source] * covered * share;
    const green = frame.data[source + 1] * covered * share;
    const blue = frame.data[source + 2] * covered * share;
    for (const stamp of stamps) {
      const column = x + stamp.x;
      const row = y + stamp.y;
      if (column < 0 || column >= sum.width || row < 0 || row >= sum.height)
        continue;
      const target = row * sum.width + column;
      sum.coverage[target] += coverage;
      sum.colour[target * CHANNELS] += red;
      sum.colour[target * CHANNELS + 1] += green;
      sum.colour[target * CHANNELS + 2] += blue;
    }
  });
}

/** Where the copies of a mover lie along `path`, relative to it: one per pixel of the way, up to MAX_STAMPS. */
function stampsAlong(path: Path): Point[] {
  const steps = Math.min(
    MAX_STAMPS - 1,
    Math.ceil(Math.hypot(path.dx, path.dy)),
  );
  const start = path.centred ? -0.5 : 0;
  return indices(steps + 1).map((stamp) => {
    const along = steps === 0 ? 0 : stamp / steps + start;
    return { x: Math.round(along * path.dx), y: Math.round(along * path.dy) };
  });
}
