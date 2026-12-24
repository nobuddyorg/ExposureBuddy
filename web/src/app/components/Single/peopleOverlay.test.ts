import { describe, expect, it } from 'vitest';

import type {
  FoundInstances,
  InstanceMask,
} from '../../vision/effects/instanceMask';
import {
  PAINTED_IN,
  PAINTED_OUT,
  UNPAINTED,
} from '../../vision/effects/peopleEdit';
import { detectionPixels, paintedTint } from './peopleOverlay';

const ACCENT = [242, 163, 58];
const GREY = [200, 200, 200];

const block = (x: number, y: number, side: number): InstanceMask => ({
  score: 0.9,
  bounds: { x, y, width: side, height: side },
  data: new Uint8Array(side * side).fill(255),
});

/** Row `y` of an RGBA overlay `width` wide, as one letter per pixel: O outline, I inside, - clear. */
function row(pixels: Uint8ClampedArray, width: number, y: number): string {
  return Array.from({ length: width }, (_, x) => {
    const alpha = pixels[(y * width + x) * 4 + 3];
    if (alpha === 230) return 'O';
    if (alpha === 70) return 'I';
    return alpha === 0 ? '-' : '?';
  }).join('');
}

const colourAt = (
  pixels: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
) => Array.from(pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));

describe('detectionPixels', () => {
  it('outlines an included instance in the accent, a pixel wide on a small photo, and fills its inside lightly', () => {
    const found: FoundInstances = {
      width: 8,
      height: 7,
      instances: [block(2, 1, 5)],
    };
    const pixels = detectionPixels(found, []);
    expect(pixels).toHaveLength(8 * 7 * 4);
    expect(Array.from({ length: 7 }, (_, y) => row(pixels, 8, y))).toEqual([
      '--------',
      '--OOOOO-',
      '--OIIIO-',
      '--OIIIO-',
      '--OIIIO-',
      '--OOOOO-',
      '--------',
    ]);
    expect(colourAt(pixels, 8, 2, 1)).toEqual(ACCENT);
    expect(colourAt(pixels, 8, 4, 3)).toEqual(ACCENT);
  });

  it('draws a left-out instance as a grey outline alone', () => {
    const found: FoundInstances = {
      width: 8,
      height: 7,
      instances: [block(0, 0, 3), block(4, 1, 4)],
    };
    const pixels = detectionPixels(found, [1]);
    expect(row(pixels, 8, 2)).toEqual('OOO-O--O');
    expect(row(pixels, 8, 1)).toEqual('OIO-OOOO');
    expect(colourAt(pixels, 8, 4, 2)).toEqual(GREY);
    expect(colourAt(pixels, 8, 1, 1)).toEqual(ACCENT);
  });

  it('follows the shape, not the bounds: the pixels around a hole are outline too, and the hole is clear', () => {
    const ring: InstanceMask = {
      score: 0.9,
      bounds: { x: 0, y: 0, width: 7, height: 7 },
      data: Uint8Array.from({ length: 49 }, (_, at) => (at === 24 ? 0 : 255)),
    };
    const pixels = detectionPixels(
      { width: 7, height: 7, instances: [ring] },
      [],
    );
    expect(Array.from({ length: 7 }, (_, y) => row(pixels, 7, y))).toEqual([
      'OOOOOOO',
      'OIIIIIO',
      'OIOOOIO',
      'OIO-OIO',
      'OIOOOIO',
      'OIIIIIO',
      'OOOOOOO',
    ]);
  });

  it('outlines a gap in the first row and the first column on every side of it', () => {
    const gaps = [3, 3 * 7];
    const notched: InstanceMask = {
      score: 0.9,
      bounds: { x: 0, y: 0, width: 7, height: 7 },
      data: Uint8Array.from({ length: 49 }, (_, at) =>
        gaps.includes(at) ? 0 : 255,
      ),
    };
    const pixels = detectionPixels(
      { width: 7, height: 7, instances: [notched] },
      [],
    );
    expect(Array.from({ length: 7 }, (_, y) => row(pixels, 7, y))).toEqual([
      'OOO-OOO',
      'OIOOOIO',
      'OOIIIIO',
      '-OIIIIO',
      'OOIIIIO',
      'OIIIIIO',
      'OOOOOOO',
    ]);
  });

  it('widens the outline with the photo: two pixels at 640 px', () => {
    const found: FoundInstances = {
      width: 640,
      height: 8,
      instances: [block(0, 0, 8)],
    };
    const pixels = detectionPixels(found, []);
    expect(row(pixels, 640, 3).slice(0, 9)).toEqual('OOIIIIOO-');
    expect(row(pixels, 640, 1).slice(0, 9)).toEqual('OOOOOOOO-');
    expect(row(pixels, 640, 6).slice(0, 9)).toEqual('OOOOOOOO-');
    expect(row(pixels, 640, 7).slice(0, 9)).toEqual('OOOOOOOO-');
  });

  it('draws the later of two overlapping instances over the earlier', () => {
    const found: FoundInstances = {
      width: 6,
      height: 3,
      instances: [block(0, 0, 3), block(2, 0, 3)],
    };
    const pixels = detectionPixels(found, [0]);
    expect(colourAt(pixels, 6, 2, 1)).toEqual(ACCENT);
    expect(row(pixels, 6, 1)).toEqual('O-OIO-');
  });
});

describe('paintedTint', () => {
  it('tints painted-in cells in the accent and painted-out ones grey, both at 30 %, and leaves the rest clear', () => {
    const pixels = paintedTint({
      width: 3,
      height: 1,
      data: Uint8Array.of(UNPAINTED, PAINTED_IN, PAINTED_OUT),
    });
    expect(Array.from(pixels)).toEqual([
      0,
      0,
      0,
      0,
      ...ACCENT,
      76,
      ...GREY,
      76,
    ]);
  });
});
