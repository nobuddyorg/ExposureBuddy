import { describe, expect, it } from 'vitest';

import { paintStroke } from '../image/brush';
import type { CompositeParams, RgbaImage, Size, StackResult } from '../types';
import { composite } from './composite';
import {
  EMPTY_SCENE,
  GHOSTS_EVERYWHERE,
  maskGridSize,
  presetMask,
  stretchMask,
} from './ghostMask';
import {
  allPixels,
  flatFrame,
  paintRect,
  stackFrames,
} from './synthetic.test-support';

const SIZE: Size = { width: 64, height: 64 };
const GRID = maskGridSize(SIZE);
// RGB values in one row.
const ROW = SIZE.width * 3;

// Two bars that cross every row, one brighter and one darker than the scene, so every row has ghosts and glow of both signs.
function barStack(): StackResult {
  const frames = [0, 1, 2].map(() => flatFrame(SIZE, [90, 110, 130]));
  paintRect(
    frames[0].image,
    { x: 10, y: 0, width: 10, height: 64 },
    [250, 240, 230],
  );
  paintRect(
    frames[2].image,
    { x: 40, y: 0, width: 10, height: 64 },
    [5, 15, 25],
  );
  return stackFrames(frames, { rect: { x: 0, y: 0, ...SIZE } });
}

const LOOK: CompositeParams = {
  background: 'median',
  ghostStrength: 1,
  ghostBlur: 2,
  glow: 0.8,
  trails: false,
  trail: 1,
  ghostMask: GHOSTS_EVERYWHERE,
};

/** The RGB of every pixel of row `y`. */
function rgbRow(image: RgbaImage, y: number): number[] {
  return Array.from(
    image.data.subarray(y * SIZE.width * 4, (y + 1) * SIZE.width * 4),
  ).filter((_, index) => index % 4 !== 3);
}

function rgbRows(image: RgbaImage, rows: readonly number[]): number[] {
  return rows.flatMap((y) => rgbRow(image, y));
}

const range = (start: number, end: number) =>
  Array.from({ length: end - start }, (_, index) => start + index);

describe('composite under a ghost mask', () => {
  const stack = barStack();
  const background = allPixels(stack.backgrounds.median);
  const today = composite(stack, LOOK);

  it('has ghosts to hide at all: the unmasked composite is not the background', () => {
    expect(rgbRows(today, range(0, SIZE.height))).not.toEqual(background);
  });

  it('is exactly the background where the mask is 0, ghosts and glow both gone', () => {
    const empty = composite(stack, {
      ...LOOK,
      ghostMask: presetMask(GRID, 'nowhere'),
    });
    expect(rgbRows(empty, range(0, SIZE.height))).toEqual(background);
  });

  it('is exactly the composite without a mask where the mask is 1, at any grid size', () => {
    const everywhere = composite(stack, {
      ...LOOK,
      ghostMask: presetMask(GRID, 'everywhere'),
    });
    expect(everywhere.data).toEqual(today.data);
  });

  it('keeps one half as it was and empties the other, with a feathered seam between them', () => {
    const top = composite(stack, {
      ...LOOK,
      ghostMask: presetMask(GRID, 'top'),
    });
    // Cells 0–4 lie further from the seam after cell 7 than the feather reaches (3 cells), and so do cells 11–15 before it.
    const kept = range(0, 18);
    const emptied = range(46, 64);
    expect(rgbRows(top, kept)).toEqual(rgbRows(today, kept));
    expect(rgbRows(top, emptied)).toEqual(
      emptied.flatMap((y) => background.slice(y * ROW, (y + 1) * ROW)),
    );
    for (const y of range(18, 46)) {
      const row = rgbRow(top, y);
      const ghosted = rgbRow(today, y);
      row.forEach((value, index) => {
        const scene = background[y * ROW + index];
        expect(value).toBeGreaterThanOrEqual(Math.min(scene, ghosted[index]));
        expect(value).toBeLessThanOrEqual(Math.max(scene, ghosted[index]));
      });
    }
  });

  it('empties what a brush stroke painted and leaves the rest of the picture alone', () => {
    const painted = stretchMask(GHOSTS_EVERYWHERE, GRID);
    // Over the bright bar's lower rows: cells 6–15 down, 0–9 across; the feather leaves cells 0–2 down untouched.
    paintStroke(painted, {
      from: { x: 0, y: 11 },
      to: { x: 4, y: 11 },
      radius: 5,
      value: EMPTY_SCENE,
    });
    const image = composite(stack, { ...LOOK, ghostMask: painted });
    const under = (44 * SIZE.width + 15) * 3;
    expect(rgbRow(image, 44).slice(15 * 3, 16 * 3)).toEqual(
      background.slice(under, under + 3),
    );
    expect(rgbRow(image, 44)).not.toEqual(rgbRow(today, 44));
    const away = range(0, 10);
    expect(rgbRows(image, away)).toEqual(rgbRows(today, away));
  });
});
