import { dilateMask } from '../../vision/effects/dilateMask';
import { indices } from '../../vision/indices';
import type { GrayImage } from '../../vision/types';
import { rgbaWord } from './rgbaWords';

const HALF = 128;
const OPAQUE = 255;
// The dark theme's accent, as the people overlay marks who an effect covers.
const ACCENT = [242, 163, 58] as const;
// Opacity of the outline and of the inside, 0–255: the outline finds a small area, the light inside shows what it covers.
const OUTLINE_ALPHA = 230;
const INSIDE_ALPHA = 70;
const OUTLINE = rgbaWord([...ACCENT, OUTLINE_ALPHA]);
const INSIDE = rgbaWord([...ACCENT, INSIDE_ALPHA]);
// The outline is this share of the picture's long edge wide, at least a pixel: about 1.5 screen pixels on a phone.
const OUTLINE_SHARE = 1 / 320;

/** The overlay that shows what the learned fill invented, at the mask's size: the area lightly tinted in the accent, its edge outlined. */
export function inventedPixels(invented: GrayImage): Uint8ClampedArray {
  const { width, height } = invented;
  const outline = Math.max(
    1,
    Math.round(Math.max(width, height) * OUTLINE_SHARE),
  );
  const outside = dilateMask(
    {
      width,
      height,
      data: invented.data.map((value) => (value >= HALF ? 0 : OPAQUE)),
    },
    outline,
  );
  const words = new Uint32Array(invented.data.length);
  const columns = indices(width);
  for (const from of indices(words.length, width))
    for (const column of columns) {
      const pixel = from + column;
      if (invented.data[pixel] >= HALF)
        words[pixel] = outside.data[pixel] > 0 ? OUTLINE : INSIDE;
    }
  return new Uint8ClampedArray(words.buffer);
}
