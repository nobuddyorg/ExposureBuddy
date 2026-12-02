import { describe, expect, it } from 'vitest';

import type { RgbaImage } from '../types';
import { regionDeviation } from './regionDeviation';

type Colour = readonly [number, number, number];

function rgba(
  width: number,
  height: number,
  colourAt: (x: number, y: number) => Colour,
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < width * height; at += 1) {
    data.set([...colourAt(at % width, Math.floor(at / width)), 255], at * 4);
  }
  return { width, height, data };
}

const BLUE: Colour = [0, 0, 255];

describe('regionDeviation', () => {
  it('is 0 on both counts for a region of one colour, whatever lies around it', () => {
    const image = rgba(6, 5, (x, y) =>
      x >= 2 && x < 5 && y >= 1 && y < 4 ? [120, 80, 40] : BLUE,
    );
    const deviation = regionDeviation(image, {
      x: 2,
      y: 1,
      width: 3,
      height: 3,
    });
    expect(deviation.luma).toBeCloseTo(0, 10);
    expect(deviation.colour).toBeCloseTo(0, 10);
  });

  it('counts a brighter grey as luma only: the mean distance from the median', () => {
    // Inside the 2 × 2 region at (1, 2): three pixels of grey 100 and one of 140; everything else blue.
    const image = rgba(4, 5, (x, y) => {
      if (x === 2 && y === 3) return [140, 140, 140];
      if (x >= 1 && x < 3 && y >= 2 && y < 4) return [100, 100, 100];
      return BLUE;
    });
    const deviation = regionDeviation(image, {
      x: 1,
      y: 2,
      width: 2,
      height: 2,
    });
    expect(deviation.luma).toBeCloseTo(40 / 4, 10);
    expect(deviation.colour).toBeCloseTo(0, 10);
  });

  it('counts a red as far as its chroma lies from the grey around it', () => {
    // A 4 × 1 region: three greys of luma 76 and one pure red, whose luma is 76.245.
    const image = rgba(5, 3, (x, y) => {
      if (y !== 1 || x === 0) return BLUE;
      return x === 3 ? [255, 0, 0] : [76, 76, 76];
    });
    const deviation = regionDeviation(image, {
      x: 1,
      y: 1,
      width: 4,
      height: 1,
    });
    expect(deviation.luma).toBeCloseTo(0.245 / 4, 10);
    // Red's Cb is −0.168736 × 255 and its Cr 0.5 × 255; grey's are 0.
    expect(deviation.colour).toBeCloseTo(
      Math.hypot(0.168736 * 255, 0.5 * 255) / 4,
      10,
    );
  });

  it('weighs each chroma axis: a blue against greys of its own luma', () => {
    const image = rgba(3, 1, (x) => (x === 0 ? [0, 0, 255] : [29, 29, 29]));
    const deviation = regionDeviation(image, {
      x: 0,
      y: 0,
      width: 3,
      height: 1,
    });
    expect(deviation.luma).toBeCloseTo(0.07 / 3, 10);
    // Blue's Cb is 0.5 × 255 and its Cr −0.081312 × 255.
    expect(deviation.colour).toBeCloseTo(
      Math.hypot(0.5 * 255, 0.081312 * 255) / 3,
      10,
    );
  });

  it('refuses a region outside the image', () => {
    expect(() =>
      regionDeviation(
        rgba(3, 3, () => BLUE),
        { x: 0, y: 0, width: 4, height: 1 },
      ),
    ).toThrow(RangeError);
  });
});
