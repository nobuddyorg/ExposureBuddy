import { indices } from '../../vision/indices';
import type { GrayImage } from '../../vision/types';

/** Red, green, blue and opacity, each 0–255. */
export type Rgba = readonly [number, number, number, number];

const MASK_VALUES = 256;

/** `colour` as the one 32-bit word that writes the whole pixel, each channel rounded as a canvas would. */
export function rgbaWord(colour: Rgba): number {
  // Viewed through the bytes, never shifted together, so the word is right on any byte order.
  return new Uint32Array(Uint8ClampedArray.from(colour).buffer)[0];
}

/** The word of every value a mask can hold, for `maskPixels`. */
export function maskPalette(colourOf: (value: number) => Rgba): Uint32Array {
  return Uint32Array.from({ length: MASK_VALUES }, (_, value) =>
    rgbaWord(colourOf(value)),
  );
}

/** One RGBA pixel per cell of `mask`, in the colour `palette` holds for its value. */
export function maskPixels(
  mask: GrayImage,
  palette: Uint32Array,
): Uint8ClampedArray {
  const { width, data } = mask;
  const words = new Uint32Array(data.length);
  // Walked by row and column, not forEach: this runs on every pointer move of a stroke, several times faster.
  const columns = indices(width);
  for (const from of indices(data.length, width))
    for (const column of columns)
      words[from + column] = palette[data[from + column]];
  return new Uint8ClampedArray(words.buffer);
}
