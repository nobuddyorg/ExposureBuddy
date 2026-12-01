import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GrayImage, Size } from '../types';
import {
  EMPTY_SCENE,
  GHOSTS_EVERYWHERE,
  KEEP_GHOSTS,
  MASK_CELL,
  featherMask,
  maskGridSize,
  maskRows,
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

/** Every row of `mask` stretched over `size`, as one array per row. */
function sampled(source: GrayImage, size: Size): number[][] {
  const fill = maskRows(source, size);
  return Array.from({ length: size.height }, (_, y) => {
    const row = new Float32Array(size.width);
    fill(y, row);
    return Array.from(row);
  });
}

const smallMask = fc
  .record({
    width: fc.integer({ min: 1, max: 6 }),
    height: fc.integer({ min: 1, max: 6 }),
  })
  .chain((size) =>
    fc
      .uint8Array({
        minLength: size.width * size.height,
        maxLength: size.width * size.height,
      })
      .map((data) => ({ ...size, data })),
  );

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

describe('featherMask', () => {
  it('turns a step into the three-pass box ramp, exactly 0 and 1 where the step is out of reach', () => {
    const weights = featherMask(mask(8, [0, 0, 0, 0, 255, 255, 255, 255]));
    const ramp = [0, 1, 4, 10, 17, 23, 26, 27].map((ninth) => ninth / 27);
    Array.from(weights).forEach((weight, index) =>
      expect(weight).toBeCloseTo(ramp[index], 6),
    );
    expect(weights[0]).toBe(0);
    expect(weights[7]).toBe(1);
  });

  it('feathers down the columns as well as along the rows', () => {
    const weights = featherMask(mask(1, [255, 255, 255, 255, 0, 0, 0, 0]));
    expect(Array.from(weights)).toEqual(
      Array.from(featherMask(mask(8, [255, 255, 255, 255, 0, 0, 0, 0]))),
    );
  });

  it('keeps a uniform mask exactly 0 or exactly 1', () => {
    const size = { width: 5, height: 4 };
    expect(featherMask(uniform(size, 255)).every((w) => w === 1)).toBe(true);
    expect(featherMask(uniform(size, 0)).every((w) => w === 0)).toBe(true);
  });

  it('keeps every weight in [0, 1]', () => {
    fc.assert(
      fc.property(smallMask, (source) => {
        featherMask(source).forEach((weight) => {
          expect(weight).toBeGreaterThanOrEqual(0);
          expect(weight).toBeLessThanOrEqual(1);
        });
      }),
    );
  });
});

describe('maskRows', () => {
  it('weighs every pixel by exactly 1 under a mask that keeps the ghosts, and exactly 0 under an empty one', () => {
    const size = { width: 13, height: 7 };
    const grid = { width: 3, height: 2 };
    const every = (weight: number): number[] =>
      Array.from({ length: size.width * size.height }, () => weight);
    expect(sampled(uniform(grid, KEEP_GHOSTS), size).flat()).toEqual(every(1));
    expect(sampled(GHOSTS_EVERYWHERE, size).flat()).toEqual(every(1));
    expect(sampled(uniform(grid, EMPTY_SCENE), size).flat()).toEqual(every(0));
  });

  it('interpolates between cell centres and holds the edge cells out to the border', () => {
    const step = mask(8, [0, 0, 0, 0, 255, 255, 255, 255]);
    const feathered = featherMask(step);
    const [row] = sampled(step, { width: 32, height: 1 });
    // Pixel p's centre is at (p + 0.5) / 4 − 0.5 cells: pixel 2 an eighth of the way from cell 0's centre to cell 1's.
    expect(row[0]).toBe(0);
    expect(row[1]).toBe(0);
    expect(row[2]).toBeCloseTo(feathered[1] * 0.125, 6);
    expect(row[13]).toBeCloseTo(
      feathered[2] + (feathered[3] - feathered[2]) * 0.875,
      6,
    );
    expect(row[30]).toBe(1);
    expect(row[31]).toBe(1);
  });

  it('interpolates down the rows the same way', () => {
    const across = sampled(mask(8, [255, 255, 255, 255, 0, 0, 0, 0]), {
      width: 32,
      height: 1,
    })[0];
    const down = sampled(mask(1, [255, 255, 255, 255, 0, 0, 0, 0]), {
      width: 1,
      height: 32,
    }).map(([weight]) => weight);
    expect(down).toEqual(across);
  });

  it('stays in [0, 1] and between the weights of the cells around each pixel', () => {
    fc.assert(
      fc.property(
        smallMask,
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 20 }),
        (source, width, height) => {
          const weights = featherMask(source);
          const lowest = Math.min(...weights);
          const highest = Math.max(...weights);
          sampled(source, { width, height })
            .flat()
            .forEach((weight) => {
              expect(weight).toBeGreaterThanOrEqual(Math.max(0, lowest));
              expect(weight).toBeLessThanOrEqual(Math.min(1, highest));
            });
        },
      ),
    );
  });
});
