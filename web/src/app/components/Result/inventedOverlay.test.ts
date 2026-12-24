import { describe, expect, it } from 'vitest';

import { inventedPixels } from './inventedOverlay';

const ACCENT = [242, 163, 58];

function alphaOf(pixels: Uint8ClampedArray): number[] {
  return Array.from(
    { length: pixels.length / 4 },
    (_, at) => pixels[at * 4 + 3],
  );
}

describe('inventedPixels', () => {
  it('outlines the invented area and tints its inside lightly, in the accent, and leaves the rest clear', () => {
    // A 5 × 5 square in a 7 × 7 picture: a one-pixel outline (the long edge is under 320) round a 3 × 3 inside.
    const data = new Uint8Array(49);
    for (let y = 1; y <= 5; y += 1)
      for (let x = 1; x <= 5; x += 1) data[y * 7 + x] = 255;
    const pixels = inventedPixels({ width: 7, height: 7, data });
    const alpha = alphaOf(pixels);
    expect(alpha[0]).toBe(0);
    expect(alpha[1 * 7 + 1]).toBe(230);
    expect(alpha[1 * 7 + 3]).toBe(230);
    expect(alpha[2 * 7 + 2]).toBe(70);
    expect(alpha[3 * 7 + 3]).toBe(70);
    expect(Array.from(pixels.subarray(24 * 4, 24 * 4 + 3))).toEqual(ACCENT);
    expect(Array.from(pixels.subarray(0, 4))).toEqual([0, 0, 0, 0]);
  });

  it('counts a pixel as invented from 128 on, inside the area as on its edge', () => {
    // A 5 × 5 square of 128 in a 7 × 7 picture whose corner is 127.
    const data = new Uint8Array(49);
    for (let y = 1; y <= 5; y += 1)
      for (let x = 1; x <= 5; x += 1) data[y * 7 + x] = 128;
    data[0] = 127;
    const alpha = alphaOf(inventedPixels({ width: 7, height: 7, data }));
    expect(alpha[0]).toBe(0);
    expect(alpha[1 * 7 + 1]).toBe(230);
    expect(alpha[3 * 7 + 3]).toBe(70);
  });

  it('draws the outline a 320th of the long edge wide', () => {
    // 640 wide: two pixels of outline, then the inside.
    const data = new Uint8Array(640 * 3).fill(255);
    for (const y of [0, 1, 2]) data[y * 640] = 0;
    const alpha = alphaOf(inventedPixels({ width: 640, height: 3, data }));
    expect(alpha.slice(640, 645)).toEqual([0, 230, 230, 70, 70]);
    // The area reaches the last row, and so does its drawing.
    expect(alpha.slice(2 * 640, 2 * 640 + 5)).toEqual([0, 230, 230, 70, 70]);
  });
});
