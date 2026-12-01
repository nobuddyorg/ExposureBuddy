import { indices } from '../indices';
import type { Rect, RgbaImage } from '../types';
import { quantile } from './quantile';
import { requireInside } from './rect';

/** How far a region strays from its own median colour, in 8-bit levels. */
export interface ColourDeviation {
  /** Mean absolute difference of the luma (Rec. 601 Y) from the region's median Y. */
  readonly luma: number;
  /** Mean distance of the chroma (Cb, Cr) from the region's median Cb and Cr. */
  readonly colour: number;
}

/** How far the pixels of `rect` stray from the region's median luma and chroma; a uniform region scores 0 on both. */
export function regionDeviation(image: RgbaImage, rect: Rect): ColourDeviation {
  requireInside(image, rect);
  const count = rect.width * rect.height;
  const luma = new Float64Array(count);
  const blue = new Float64Array(count);
  const red = new Float64Array(count);
  for (const pixel of indices(count)) {
    const x = rect.x + (pixel % rect.width);
    const y = rect.y + Math.floor(pixel / rect.width);
    const at = (y * image.width + x) * 4;
    const [r, g, b] = [image.data[at], image.data[at + 1], image.data[at + 2]];
    luma[pixel] = 0.299 * r + 0.587 * g + 0.114 * b;
    blue[pixel] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    red[pixel] = 0.5 * r - 0.418688 * g - 0.081312 * b;
  }
  const [medianLuma, medianBlue, medianRed] = [luma, blue, red].map((values) =>
    quantile(values, 0.5),
  );
  let lumaSum = 0;
  let colourSum = 0;
  for (const pixel of indices(count)) {
    lumaSum += Math.abs(luma[pixel] - medianLuma);
    colourSum += Math.hypot(blue[pixel] - medianBlue, red[pixel] - medianRed);
  }
  return { luma: lumaSum / count, colour: colourSum / count };
}
