import { describe, expect, it } from 'vitest';

import { maskPalette, maskPixels, rgbaWord } from './rgbaWords';

const bytesOf = (word: number) =>
  Array.from(new Uint8Array(Uint32Array.of(word).buffer));

describe('rgbaWord', () => {
  it('holds red, green, blue and opacity in the order a canvas stores them', () => {
    expect(bytesOf(rgbaWord([242, 163, 58, 230]))).toEqual([242, 163, 58, 230]);
  });

  it('rounds and clamps a channel as a canvas pixel does', () => {
    expect(bytesOf(rgbaWord([300, -4, 76.5, 76.6]))).toEqual([255, 0, 76, 77]);
  });
});

describe('maskPixels', () => {
  it('gives every value a mask can hold its own colour, one pixel per cell', () => {
    const values = Array.from({ length: 256 }, (_, value) => value);
    const palette = maskPalette((value) => [value, 255 - value, 7, value]);
    const pixels = maskPixels(
      { width: 256, height: 1, data: Uint8Array.from(values) },
      palette,
    );
    expect(Array.from(pixels)).toEqual(
      values.flatMap((value) => [value, 255 - value, 7, value]),
    );
  });
});
