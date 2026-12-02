import { readFile } from 'node:fs/promises';

import { requireInside } from '../../vision/quality/rect';
import type { Rect, Size } from '../../vision/types';

/** A part of the scene marked by hand on the reference photo, in its pixels (EXIF orientation applied). */
export interface MarkedRect extends Rect {
  readonly name: string;
  /** What is there, so the next person can check the mark against the photo. */
  readonly note: string;
}

/** The regions file of one burst, `benchmark/regions/<burst>.json`; rectangles and names only, no image content. */
export interface BurstRegions {
  /** The photo the regions are marked on, which the benchmark makes the reference. */
  readonly reference: string;
  /** Static parts of the scene, in its centre and towards its corners: sharpness kept and alignment residual are measured there. */
  readonly patches: readonly MarkedRect[];
  /** Ground that people cross: ghost residue is measured there. */
  readonly ground: MarkedRect;
}

/** The regions marked for a burst; throws, saying what to do, when the burst has none yet. */
export async function readRegions(path: string): Promise<BurstRegions> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(
      `No regions are marked for this burst: write ${path} (see docs/how-to/developer-guide.md).`,
      { cause: error },
    );
  }
  return JSON.parse(text) as BurstRegions;
}

/** `rect` in the reference photo's pixels, at the working size `scale` times as large. */
export function scaled(rect: Rect, scale: number): Rect {
  const x = Math.round(rect.x * scale);
  const y = Math.round(rect.y * scale);
  return {
    x,
    y,
    width: Math.round((rect.x + rect.width) * scale) - x,
    height: Math.round((rect.y + rect.height) * scale) - y,
  };
}

/** `rect` grown by `margin` pixels on every side. */
export function grown(rect: Rect, margin: number): Rect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + 2 * margin,
    height: rect.height + 2 * margin,
  };
}

/** `rect` in the coordinates of `crop`, whose corner is the origin there. */
export function withinCrop(rect: Rect, crop: Rect): Rect {
  return { ...rect, x: rect.x - crop.x, y: rect.y - crop.y };
}

/** Throws, naming the region, unless `rect` lies inside an image of `size`. */
export function requireMarkedInside(
  name: string,
  size: Size,
  rect: Rect,
): void {
  try {
    requireInside(size, rect);
  } catch (error) {
    throw new Error(
      `The region "${name}" leaves the picture: move it inwards in the burst's regions file.`,
      { cause: error },
    );
  }
}
