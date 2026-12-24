import { gridTaps, stretchedBounds } from '../effects/bilinear';
import { featherMask, growRect, maskBounds, resizeMask } from '../effects/mask';
import {
  addSmear,
  type Mover,
  type Path,
  type SmearSum,
} from '../effects/smear';
import type { GrayImage, RgbaImage, Size } from '../types';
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

/** The area of `pixels` of a `mask`-sized grid on a `target`-sized picture, with a soft edge, cut to where it can reach; null for no pixels. */
function weightOf(
  pixels: readonly number[],
  mask: Size,
  target: Size,
): Pick<Mover, 'weight' | 'origin'> | null {
  const area = {
    width: mask.width,
    height: mask.height,
    data: new Uint8Array(mask.width * mask.height),
  };
  for (const pixel of pixels) area.data[pixel] = 255;
  const covered = maskBounds(area, 0);
  if (!covered) return null;
  const edge = Math.max(
    1,
    Math.round(EDGE_SHARE * Math.max(target.width, target.height)),
  );
  // The two box blurs of the soft edge reach `edge` pixels each; past that the weight is 0.
  const origin = growRect(
    stretchedBounds(covered, gridTaps(mask, target)),
    2 * edge,
    target,
  );
  return {
    weight: featherMask(resizeMask(area, target, origin), edge),
    origin,
  };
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
  const place = (pixels: readonly number[], path: Path) => {
    const placed = weightOf(pixels, standing, image);
    if (placed) addSmear(sum, { frame: image, ...placed }, path);
  };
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
