import type {
  FoundInstances,
  InstanceMask,
} from '../../vision/effects/instanceMask';
import { dilateMask } from '../../vision/effects/dilateMask';
import { PAINTED_IN, PAINTED_OUT } from '../../vision/effects/peopleEdit';
import { indices } from '../../vision/indices';
import type { GrayImage } from '../../vision/types';

type Rgb = readonly [number, number, number];

// The dark theme's accent marks who the effect covers; a neutral grey who it leaves as photographed.
const INCLUDED: Rgb = [242, 163, 58];
const EXCLUDED: Rgb = [200, 200, 200];
const OPAQUE = 255;
const RGBA = 4;
// Opacity of an instance's outline and of its inside, 0–255; a left-out instance shows its outline alone.
const OUTLINE_ALPHA = 230;
const INSIDE_ALPHA = 70;
// The outline is this share of the photo's long edge wide, at least a pixel: about 1.5 screen pixels on a phone.
const OUTLINE_SHARE = 1 / 320;
// A painted cell's tint, as the ghost brush tints the cells it empties.
const PAINT_ALPHA = 0.3 * OPAQUE;

/** How wide the outline is drawn, in pixels of a `found`-sized overlay. */
function outlineWidth(found: FoundInstances): number {
  return Math.max(
    1,
    Math.round(Math.max(found.width, found.height) * OUTLINE_SHARE),
  );
}

/** Per pixel of `instance`'s bounds, whether it lies within `width` pixels (a square) of a pixel off the instance. */
function edgeOf(instance: InstanceMask, width: number): Uint8Array {
  const { bounds } = instance;
  // Padded by the width on every side, so the instance's own border counts as next to the outside.
  const padded = {
    width: bounds.width + 2 * width,
    height: bounds.height + 2 * width,
  };
  const outside = new Uint8Array(padded.width * padded.height).fill(OPAQUE);
  for (const y of indices(bounds.height))
    for (const x of indices(bounds.width))
      if (instance.data[y * bounds.width + x] > 0)
        outside[(y + width) * padded.width + x + width] = 0;
  const near = dilateMask({ ...padded, data: outside }, width);
  return Uint8Array.from(instance.data, (_, pixel) =>
    near.data[
      (Math.floor(pixel / bounds.width) + width) * padded.width +
        (pixel % bounds.width) +
        width
    ] > 0
      ? 1
      : 0,
  );
}

/**
 * The overlay that shows what was found, at `found`'s size: every instance outlined, in the accent and lightly filled while the
 * effect covers it, in grey and empty once left out. Where two overlap the later one is drawn.
 */
export function detectionPixels(
  found: FoundInstances,
  excluded: readonly number[],
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(found.width * found.height * RGBA);
  const width = outlineWidth(found);
  found.instances.forEach((instance, index) => {
    const included = !excluded.includes(index);
    const colour = included ? INCLUDED : EXCLUDED;
    const insideAlpha = included ? INSIDE_ALPHA : 0;
    const edge = edgeOf(instance, width);
    const { bounds } = instance;
    instance.data.forEach((value, pixel) => {
      if (value === 0) return;
      const x = bounds.x + (pixel % bounds.width);
      const y = bounds.y + Math.floor(pixel / bounds.width);
      const at = (y * found.width + x) * RGBA;
      pixels.set(colour, at);
      pixels[at + 3] = edge[pixel] ? OUTLINE_ALPHA : insideAlpha;
    });
  });
  return pixels;
}

/** The tint over the single photo's painted cells: the accent where painted in, grey where painted out, clear elsewhere. */
export function paintedTint(painted: GrayImage): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(painted.data.length * RGBA);
  painted.data.forEach((cell, at) => {
    if (cell === PAINTED_IN) pixels.set([...INCLUDED, PAINT_ALPHA], at * RGBA);
    if (cell === PAINTED_OUT) pixels.set([...EXCLUDED, PAINT_ALPHA], at * RGBA);
  });
  return pixels;
}
