import type { GrayImage, RgbaImage } from '../types';

const RGBA = 4;
const MARKED = 255;
const MARKED_FROM = 128;

/** How far a shadow is followed from its mover, as a share of the photo's long edge: about a person's height in a crowd shot. */
export const SHADOW_REACH_SHARE = 0.06;
/** A pixel is in shadow when its luma lies at least this many levels below the background's … */
const SHADOW_DROP_LEVELS = 12;
/** … and is at most this percentage of the background's luma: a sunny wall dimmed by a passing cloud keeps more. */
const SHADOW_PERCENT = 85;

/** Rec. 601 luma of the pixel at `offset` (RGBA), in thousandths of a level, so the comparisons stay exact. */
function lumaAt(image: RgbaImage, offset: number): number {
  return (
    299 * image.data[offset] +
    587 * image.data[offset + 1] +
    114 * image.data[offset + 2]
  );
}

/** Whether `frame` is darker than `background` at `pixel` as a shadow darkens it. */
function isShadowed(
  frame: RgbaImage,
  background: RgbaImage,
  pixel: number,
): boolean {
  const lit = lumaAt(background, pixel * RGBA);
  const seen = lumaAt(frame, pixel * RGBA);
  return (
    lit - seen >= SHADOW_DROP_LEVELS * 1000 &&
    seen * 100 <= lit * SHADOW_PERCENT
  );
}

/**
 * The shadows of the movers of one frame: every pixel outside `movers` (128 and up) that is darker than `background` there
 * (`SHADOW_DROP_LEVELS`, `SHADOW_PERCENT`) and joined to a mover by such pixels, four-connected, at most `reach` steps from it.
 * `frame`, `background` and `movers` share one size, the frame laid over the reference; 255 marks a shadow, 0 the rest.
 */
export function moverShadows(input: {
  readonly frame: RgbaImage;
  readonly background: RgbaImage;
  readonly movers: GrayImage;
  readonly reach: number;
}): GrayImage {
  const { frame, background, movers, reach } = input;
  const { width, height } = movers;
  const shadows = new Uint8Array(width * height);
  // Steps from the nearest mover, 0 on the movers; -1 not reached.
  const steps = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let tail = 0;
  movers.data.forEach((value, pixel) => {
    if (value < MARKED_FROM) return;
    steps[pixel] = 0;
    queue[tail] = pixel;
    tail += 1;
  });
  for (let head = 0; head < tail; head += 1) {
    const pixel = queue[head];
    if (steps[pixel] >= reach) continue;
    const x = pixel % width;
    // Off the image the index leaves the array, whose reads are undefined, never -1: those neighbours are skipped.
    const neighbours = [
      x > 0 ? pixel - 1 : -1,
      x < width - 1 ? pixel + 1 : -1,
      pixel - width,
      pixel + width,
    ];
    for (const next of neighbours) {
      if (steps[next] !== -1) continue;
      if (!isShadowed(frame, background, next)) continue;
      steps[next] = steps[pixel] + 1;
      shadows[next] = MARKED;
      queue[tail] = next;
      tail += 1;
    }
  }
  return { width, height, data: shadows };
}
