import { indices } from '../../vision/indices';
import type { GrayImage } from '../../vision/types';

/** Red, green, blue and opacity, each 0–255. */
type Rgba = readonly [number, number, number, number];

/** The word of a pixel nothing is drawn on. */
export const CLEAR = 0;

const MASK_VALUES = 256;

/** `colour` as the one 32-bit word that writes the whole pixel, each channel rounded as a canvas would. */
export function rgbaWord(colour: Rgba): number {
  // Viewed through the bytes, never shifted together, so the word is right on any byte order.
  const word = new Uint32Array(1);
  new Uint8ClampedArray(word.buffer).set(colour);
  return word[0];
}

/** One RGBA pixel per cell of `mask`, as the word `wordOf` gives for its value. */
export function maskPixels(
  mask: GrayImage,
  wordOf: (value: number) => number,
): Uint8ClampedArray {
  const { width, data } = mask;
  const palette = Uint32Array.from({ length: MASK_VALUES }, (_, value) =>
    wordOf(value),
  );
  const words = new Uint32Array(data.length);
  // Walked by row and column, not forEach: this runs on every pointer move of a stroke, several times faster.
  const columns = indices(width);
  for (const from of indices(data.length, width))
    for (const column of columns)
      words[from + column] = palette[data[from + column]];
  return new Uint8ClampedArray(words.buffer);
}
