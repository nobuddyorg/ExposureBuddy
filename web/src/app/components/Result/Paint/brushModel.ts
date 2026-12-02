import type { GrayImage, Point, Size } from '../../../vision/types';

/** What a stroke paints: the composite as it is, ghosts included, or the background alone. */
export type Brush = 'keep' | 'empty';
export type BrushSize = 'small' | 'medium' | 'large';

export const BRUSH_SIZES: readonly BrushSize[] = ['small', 'medium', 'large'];

/** How many strokes and presets Undo goes back; each step keeps one mask, a sixteenth of a byte per pixel of the result. */
export const UNDO_STEPS = 20;

// The brush's radius as a share of the picture's long edge, so a size covers the same part of any result.
const RADIUS_SHARE: Record<BrushSize, number> = {
  small: 0.03,
  medium: 0.06,
  large: 0.12,
};

// The tint over a cell that shows the empty scene: the dark theme's accent, at most this opaque.
const TINT = [242, 163, 58] as const;
const TINT_OPACITY = 0.3;
const RGBA = 4;
const OPAQUE = 255;

/** The brush's radius in cells of `grid`. */
export function brushRadius(size: BrushSize, grid: Size): number {
  return RADIUS_SHARE[size] * Math.max(grid.width, grid.height);
}

/** Where an element sits on screen, as getBoundingClientRect reports it. */
interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface CellQuery {
  /** A position on screen, as a pointer event's clientX and clientY. */
  readonly point: Point;
  /** The element the grid is stretched over. */
  readonly box: ScreenBox;
  readonly grid: Size;
}

/** The screen position as a position on the grid, in cells. */
export function toCell({ point, box, grid }: CellQuery): Point {
  return {
    x: ((point.x - box.left) / box.width) * grid.width,
    y: ((point.y - box.top) / box.height) * grid.height,
  };
}

/** `earlier` with `mask` added as the newest step to undo, the oldest dropped beyond UNDO_STEPS. */
export function remember(
  earlier: readonly GrayImage[],
  mask: GrayImage,
): readonly GrayImage[] {
  return [...earlier, mask].slice(-UNDO_STEPS);
}

/** The overlay that shows `mask` while painting: clear where the ghosts stay, tinted the more the emptier a cell is. */
export function overlayPixels(mask: GrayImage): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(mask.data.length * RGBA);
  mask.data.forEach((keep, cell) => {
    pixels.set(TINT, cell * RGBA);
    pixels[cell * RGBA + 3] = (OPAQUE - keep) * TINT_OPACITY;
  });
  return pixels;
}
