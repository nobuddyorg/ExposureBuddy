import { featherMask, growRect, resizeMask } from '../effects/mask';
import { addSmear, type Path, type SmearSum } from '../effects/smear';
import type { GrayImage, Rect, RgbaImage, Size } from '../types';
import { areasOf } from './areas';
import { MIN_TRACKED_AREA, type TrackedArea } from './trackAreas';

/** How the movers of a burst are drawn as trails. */
export interface TrailSettings {
  /** How far people who stand about are blurred, as a share of the long edge; 0 leaves them as they are. */
  readonly standingBlur: number;
}

/** How many frames of a burst get their movers smeared: the streaks bridge the gaps between them, so a few are as good as all. */
export const MAX_TRAIL_FRAMES = 8;

/** The soft edge of a mover's streak, as a share of the long edge. */
const EDGE_SHARE = 0.001;

/** The area of `pixels` of a `mask`-sized grid on a `target`-sized picture, with a soft edge: only the box around it, and where that lies. */
function weightOf(
  pixels: readonly number[],
  mask: Size,
  target: Size,
): { readonly weight: GrayImage; readonly origin: Rect } {
  const data = new Uint8Array(mask.width * mask.height);
  for (const pixel of pixels) data[pixel] = 255;
  const edge = Math.max(
    1,
    Math.round(EDGE_SHARE * Math.max(target.width, target.height)),
  );
  const box = boxOf(pixels, mask.width);
  const across = target.width / mask.width;
  const down = target.height / mask.height;
  // Interpolating reaches one mask pixel past the area and the two blurs of the edge two radii past that, all of it in the box.
  const origin = growRect(
    {
      x: Math.floor((box.x - 1) * across),
      y: Math.floor((box.y - 1) * down),
      width: Math.ceil((box.width + 2) * across) + 1,
      height: Math.ceil((box.height + 2) * down) + 1,
    },
    2 * edge + 1,
    target,
  );
  const resized = resizeMask({ ...mask, data }, target, origin);
  return { weight: featherMask(resized, edge), origin };
}

/** The smallest rectangle holding every one of `pixels`, offsets in rows of `width`. */
function boxOf(pixels: readonly number[], width: number): Rect {
  let left = Infinity;
  let right = 0;
  let top = Infinity;
  let bottom = 0;
  for (const pixel of pixels) {
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** What one sampled frame contributes: its movers, each smeared along its way to the next sample, and people who stand about, blurred. */
export interface TrailFrame {
  /** The frame aligned to the reference, at the working size. */
  readonly image: RgbaImage;
  readonly moving: readonly TrackedArea[];
  /** Mask-sized: where people who stand about are. */
  readonly standing: GrayImage;
}

/** Adds the trails of one sampled frame to `sum`. */
export function addTrailFrame(
  sum: SmearSum,
  frame: TrailFrame,
  settings: TrailSettings,
): void {
  const { image, standing } = frame;
  const scale = image.width / standing.width;
  const longEdge = Math.max(image.width, image.height);
  const blur = settings.standingBlur * longEdge;
  const place = (pixels: readonly number[], path: Path) =>
    addSmear(sum, { frame: image, ...weightOf(pixels, standing, image) }, path);
  for (const area of frame.moving) {
    if (area.standing) {
      if (blur > 0) place(area.pixels, { dx: blur, dy: 0, centred: true });
      continue;
    }
    place(area.pixels, {
      dx: area.step.x * scale,
      dy: area.step.y * scale,
      centred: false,
    });
  }
  if (blur === 0) return;
  for (const pixels of areasOf(standing)) {
    if (pixels.length < MIN_TRACKED_AREA) continue;
    place(pixels, { dx: blur, dy: 0, centred: true });
  }
}
