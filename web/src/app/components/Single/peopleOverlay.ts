import type {
  FoundInstances,
  InstanceMask,
} from '../../vision/effects/instanceMask';
import { dilateMask } from '../../vision/effects/dilateMask';
import { PAINTED_IN, PAINTED_OUT } from '../../vision/effects/peopleEdit';
import { indices } from '../../vision/indices';
import type { GrayImage } from '../../vision/types';
import { maskPalette, maskPixels, rgbaWord } from '../Result/rgbaWords';

type Rgb = readonly [number, number, number];

// The dark theme's accent marks who the effect covers; a neutral grey who it leaves as photographed.
const INCLUDED: Rgb = [242, 163, 58];
const EXCLUDED: Rgb = [200, 200, 200];
const OPAQUE = 255;
// Opacity of an instance's outline and of its inside, 0–255; a left-out instance shows its outline alone.
const OUTLINE_ALPHA = 230;
const INSIDE_ALPHA = 70;
// The outline is this share of the photo's long edge wide, at least a pixel: about 1.5 screen pixels on a phone.
const OUTLINE_SHARE = 1 / 320;
// A painted cell's tint, as the ghost brush tints the cells it empties.
const PAINT_ALPHA = 0.3 * OPAQUE;

const COVERED = {
  outline: rgbaWord([...INCLUDED, OUTLINE_ALPHA]),
  inside: rgbaWord([...INCLUDED, INSIDE_ALPHA]),
};
const LEFT_OUT = {
  outline: rgbaWord([...EXCLUDED, OUTLINE_ALPHA]),
  inside: rgbaWord([...EXCLUDED, 0]),
};
const PAINT_TINTS = maskPalette((cell) => {
  if (cell === PAINTED_IN) return [...INCLUDED, PAINT_ALPHA];
  if (cell === PAINTED_OUT) return [...EXCLUDED, PAINT_ALPHA];
  return [0, 0, 0, 0];
});

/** How wide the outline is drawn, in pixels of a `found`-sized overlay. */
function outlineWidth(found: FoundInstances): number {
  return Math.max(
    1,
    Math.round(Math.max(found.width, found.height) * OUTLINE_SHARE),
  );
}

/** Per pixel of `instance`'s bounds, above 0 where it lies within `width` pixels (a square) of a pixel off the instance. */
function edgeOf(instance: InstanceMask, width: number): Uint8Array {
  const { bounds, data } = instance;
  // Padded by the width on every side, so the instance's own border counts as next to the outside.
  const padded = {
    width: bounds.width + 2 * width,
    height: bounds.height + 2 * width,
  };
  const outside = new Uint8Array(padded.width * padded.height).fill(OPAQUE);
  const rows = indices(bounds.height);
  const columns = indices(bounds.width);
  const paddedRow = (y: number) => (y + width) * padded.width + width;
  for (const y of rows)
    for (const x of columns)
      if (data[y * bounds.width + x] > 0) outside[paddedRow(y) + x] = 0;
  const near = dilateMask({ ...padded, data: outside }, width);
  const edge = new Uint8Array(data.length);
  for (const y of rows)
    edge.set(
      near.data.subarray(paddedRow(y), paddedRow(y) + bounds.width),
      y * bounds.width,
    );
  return edge;
}

/**
 * The overlay that shows what was found, at `found`'s size: every instance outlined, in the accent and lightly filled while the
 * effect covers it, in grey and empty once left out. Where two overlap the later one is drawn.
 */
export function detectionPixels(
  found: FoundInstances,
  excluded: readonly number[],
): Uint8ClampedArray {
  const words = new Uint32Array(found.width * found.height);
  const width = outlineWidth(found);
  found.instances.forEach((instance, index) => {
    const look = excluded.includes(index) ? LEFT_OUT : COVERED;
    const edge = edgeOf(instance, width);
    const { bounds, data } = instance;
    const columns = indices(bounds.width);
    for (const row of indices(bounds.height)) {
      const from = (bounds.y + row) * found.width + bounds.x;
      for (const column of columns) {
        const pixel = row * bounds.width + column;
        if (data[pixel] > 0)
          words[from + column] = edge[pixel] > 0 ? look.outline : look.inside;
      }
    }
  });
  return new Uint8ClampedArray(words.buffer);
}

/** The tint over the single photo's painted cells: the accent where painted in, grey where painted out, clear elsewhere. */
export function paintedTint(painted: GrayImage): Uint8ClampedArray {
  return maskPixels(painted, PAINT_TINTS);
}
