import { describe, expect, it } from 'vitest';

import type { GrayImage, Size } from '../types';
import {
  EMPTY_SCENE,
  GHOSTS_EVERYWHERE,
  KEEP_GHOSTS,
  MASK_CELL,
  maskGridSize,
  presetMask,
  stretchMask,
} from './ghostMask';

function mask(width: number, cells: readonly number[]): GrayImage {
  return {
    width,
    height: cells.length / width,
    data: Uint8Array.from(cells),
  };
}

function uniform(size: Size, value: number): GrayImage {
  return {
    ...size,
    data: new Uint8Array(size.width * size.height).fill(value),
  };
}

describe('maskGridSize', () => {
  it('gives one cell per four pixels a side, a partial cell at the far edges', () => {
    expect(MASK_CELL).toBe(4);
    expect(maskGridSize({ width: 640, height: 480 })).toEqual({
      width: 160,
      height: 120,
    });
    expect(maskGridSize({ width: 601, height: 449 })).toEqual({
      width: 151,
      height: 113,
    });
  });
});

describe('presetMask', () => {
  const grid = { width: 2, height: 5 };

  it('keeps the ghosts everywhere or nowhere', () => {
    expect(presetMask(grid, 'everywhere')).toEqual(uniform(grid, KEEP_GHOSTS));
    expect(presetMask(grid, 'nowhere')).toEqual(uniform(grid, EMPTY_SCENE));
  });

  it('keeps them in one half, the middle row of an odd height going to the bottom', () => {
    const keep = KEEP_GHOSTS;
    expect(Array.from(presetMask(grid, 'top').data)).toEqual([
      keep,
      keep,
      keep,
      keep,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
    expect(Array.from(presetMask(grid, 'bottom').data)).toEqual([
      0,
      0,
      0,
      0,
      keep,
      keep,
      keep,
      keep,
      keep,
      keep,
    ]);
  });
});

describe('stretchMask', () => {
  it('stretches the one cell a result opens with over the whole grid', () => {
    const grid = { width: 3, height: 2 };
    expect(stretchMask(GHOSTS_EVERYWHERE, grid)).toEqual(
      uniform(grid, KEEP_GHOSTS),
    );
  });

  it('repeats every cell by its nearest one', () => {
    const stretched = stretchMask(mask(2, [1, 2, 3, 4]), {
      width: 4,
      height: 3,
    });
    expect(Array.from(stretched.data)).toEqual([
      1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4,
    ]);
  });

  it('copies a mask of the same size, so painting the copy leaves the original alone', () => {
    const original = mask(2, [5, 6, 7, 8]);
    const copy = stretchMask(original, original);
    copy.data[0] = 0;
    expect(Array.from(original.data)).toEqual([5, 6, 7, 8]);
    expect(Array.from(copy.data)).toEqual([0, 6, 7, 8]);
  });
});
