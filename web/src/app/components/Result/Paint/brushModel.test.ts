import { describe, expect, it } from 'vitest';

import type { GrayImage } from '../../../vision/types';
import {
  BRUSH_SIZES,
  UNDO_STEPS,
  brushRadius,
  overlayPixels,
  remember,
  toCell,
} from './brushModel';

const step = (value: number): GrayImage => ({
  width: 1,
  height: 1,
  data: Uint8Array.of(value),
});

describe('brushRadius', () => {
  it('is 3, 6 and 12 % of the grid’s long edge, landscape or portrait', () => {
    expect(BRUSH_SIZES).toEqual(['small', 'medium', 'large']);
    const landscape = { width: 200, height: 150 };
    expect(BRUSH_SIZES.map((size) => brushRadius(size, landscape))).toEqual([
      6, 12, 24,
    ]);
    expect(brushRadius('medium', { width: 150, height: 200 })).toBe(12);
  });
});

describe('toCell', () => {
  it('stretches the grid over the element wherever it sits on screen', () => {
    const box = { left: 100, top: 50, width: 400, height: 300 };
    const grid = { width: 40, height: 20 };
    expect(toCell({ point: { x: 100, y: 50 }, box, grid })).toEqual({
      x: 0,
      y: 0,
    });
    expect(toCell({ point: { x: 300, y: 125 }, box, grid })).toEqual({
      x: 20,
      y: 5,
    });
    expect(toCell({ point: { x: 500, y: 350 }, box, grid })).toEqual({
      x: 40,
      y: 20,
    });
  });
});

describe('remember', () => {
  it('adds the mask as the newest step without touching the list it was given', () => {
    const earlier = [step(1)];
    const next = remember(earlier, step(2));
    expect(next.map((mask) => mask.data[0])).toEqual([1, 2]);
    expect(earlier).toHaveLength(1);
  });

  it(`keeps the newest ${UNDO_STEPS} steps and drops the oldest`, () => {
    expect(UNDO_STEPS).toBe(20);
    let earlier: readonly GrayImage[] = [];
    for (let value = 0; value < UNDO_STEPS + 3; value += 1)
      earlier = remember(earlier, step(value));
    expect(earlier).toHaveLength(UNDO_STEPS);
    expect(earlier[0].data[0]).toBe(3);
    expect(earlier.at(-1)?.data[0]).toBe(UNDO_STEPS + 2);
  });
});

describe('overlayPixels', () => {
  it('tints the empty scene in the accent, clear where the ghosts stay and partly where the mask is between', () => {
    const pixels = overlayPixels({
      width: 3,
      height: 1,
      data: Uint8Array.of(0, 255, 155),
    });
    expect(Array.from(pixels)).toEqual([
      242, 163, 58, 76, 242, 163, 58, 0, 242, 163, 58, 30,
    ]);
  });

  it('tints every mask value by the emptiness formula, rounded as a canvas pixel', () => {
    const values = Array.from({ length: 256 }, (_, value) => value);
    const pixels = overlayPixels({
      width: 256,
      height: 1,
      data: Uint8Array.from(values),
    });
    expect(pixels).toEqual(
      Uint8ClampedArray.from(
        values.flatMap((keep) => [242, 163, 58, (255 - keep) * 0.3]),
      ),
    );
  });
});
