import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GrayImage } from '../types';
import { blendFill, featherWeights } from './fillBlend';
import { pixelOf, rectMask, solidImage } from './effects.test-support';

function mask(width: number, rows: readonly string[]): GrayImage {
  const data = Uint8Array.from(rows.join(''), (cell) =>
    cell === '#' ? 255 : 0,
  );
  return { width, height: rows.length, data };
}

/** Planar RGB of `side`², every sample `color`. */
function flatOutput(side: number, color: readonly number[]): Float32Array {
  const plane = side * side;
  const output = new Float32Array(3 * plane);
  color.forEach((value, channel) =>
    output.fill(value, channel * plane, (channel + 1) * plane),
  );
  return output;
}

const rounded = (weights: Float32Array) =>
  Array.from(weights, (weight) => Math.round(weight * 1000) / 1000);

describe('featherWeights', () => {
  it('is 0 off the hole and rises one step a pixel into it, to 1 from `feather` + 1 pixels in', () => {
    expect(rounded(featherWeights(mask(7, ['.#####.']), 2))).toEqual([
      0, 0.333, 0.667, 1, 0.667, 0.333, 0,
    ]);
  });

  it('measures the distance as a chessboard does: a diagonal step is one', () => {
    const weights = featherWeights(
      mask(4, ['.###', '####', '####', '####']),
      4,
    );
    expect(rounded(weights)).toEqual([
      0, 0.2, 0.4, 0.6, 0.2, 0.2, 0.4, 0.6, 0.4, 0.4, 0.4, 0.6, 0.6, 0.6, 0.6,
      0.6,
    ]);
  });

  it('finds the nearest pixel off the hole below and to the right as well', () => {
    expect(rounded(featherWeights(mask(3, ['###', '###', '##.']), 1))).toEqual([
      1, 1, 1, 1, 0.5, 0.5, 1, 0.5, 0,
    ]);
  });

  it('carries the distance up from below over many rows', () => {
    const column = mask(1, ['#', '#', '#', '#', '#', '.']);
    expect(rounded(featherWeights(column, 3))).toEqual([
      1, 1, 0.75, 0.5, 0.25, 0,
    ]);
  });

  it('takes the border of the picture for no edge: a hole that fills it takes the model everywhere', () => {
    expect(rounded(featherWeights(mask(3, ['###', '###']), 3))).toEqual([
      1, 1, 1, 1, 1, 1,
    ]);
  });

  it('counts a pixel as hole from 128 on', () => {
    const holes = { width: 2, height: 1, data: Uint8Array.of(127, 128) };
    expect(rounded(featherWeights(holes, 0))).toEqual([0, 1]);
  });

  it('is 0 everywhere without a hole', () => {
    expect(rounded(featherWeights(mask(3, ['...', '...']), 2))).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });
});

describe('blendFill', () => {
  const whole = { x: 0, y: 0, width: 4, height: 4 };

  it('writes the model where the cell still has to be filled, mixed by the weights, and marks it filled', () => {
    const image = solidImage(4, 4, [100, 100, 100]);
    const pending = rectMask(4, 4, { x: 1, y: 1, width: 2, height: 1 });
    const weights = new Float32Array(16).fill(1);
    weights[2 * 4 + 0] = 0.5;
    weights[1 * 4 + 2] = 0.5;
    blendFill(
      image,
      {
        tile: { crop: whole, cell: whole },
        output: flatOutput(2, [200, 50, 0]),
        side: 2,
      },
      { pending, weights },
    );
    expect(pixelOf(image, 1, 1)).toEqual([200, 50, 0, 255]);
    expect(pixelOf(image, 2, 1)).toEqual([150, 75, 50, 255]);
    expect(pixelOf(image, 0, 2)).toEqual([100, 100, 100, 255]);
    expect(Array.from(pending.data).every((value) => value === 0)).toBe(true);
  });

  it('leaves what lies outside the cell to its own pass, even where it is still to fill', () => {
    const image = solidImage(4, 4, [100, 100, 100]);
    const pending = rectMask(4, 4, whole);
    blendFill(
      image,
      {
        tile: { crop: whole, cell: { x: 2, y: 0, width: 2, height: 4 } },
        output: flatOutput(2, [0, 0, 0]),
        side: 2,
      },
      { pending, weights: new Float32Array(16).fill(1) },
    );
    expect(pixelOf(image, 1, 3)).toEqual([100, 100, 100, 255]);
    expect(pixelOf(image, 2, 3)).toEqual([0, 0, 0, 255]);
    expect(pending.data[4 + 1]).toBe(255);
    expect(pending.data[4 + 2]).toBe(0);
  });

  it('stretches the model output bilinearly over the crop, where the crop lies', () => {
    const image = solidImage(6, 1, [9, 9, 9]);
    const output = new Float32Array(12);
    // Planar 2 × 2: red 0 on the left column, 200 on the right.
    output.set([0, 200, 0, 200]);
    const tile = {
      crop: { x: 2, y: 0, width: 4, height: 1 },
      cell: { x: 2, y: 0, width: 4, height: 1 },
    };
    blendFill(
      image,
      { tile, output, side: 2 },
      {
        pending: rectMask(6, 1, { x: 0, y: 0, width: 6, height: 1 }),
        weights: new Float32Array(6).fill(1),
      },
    );
    expect([0, 1, 2, 3, 4, 5].map((x) => pixelOf(image, x, 0)[0])).toEqual([
      9, 9, 0, 50, 150, 200,
    ]);
  });

  it('counts a pixel as still to fill from 128 on', () => {
    const image = solidImage(2, 1, [10, 10, 10]);
    const pending = { width: 2, height: 1, data: Uint8Array.of(127, 128) };
    blendFill(
      image,
      {
        tile: {
          crop: { x: 0, y: 0, width: 2, height: 1 },
          cell: { x: 0, y: 0, width: 2, height: 1 },
        },
        output: flatOutput(1, [90, 90, 90]),
        side: 1,
      },
      { pending, weights: new Float32Array(2).fill(1) },
    );
    expect(pixelOf(image, 0, 0)[0]).toBe(10);
    expect(pixelOf(image, 1, 0)[0]).toBe(90);
    expect(Array.from(pending.data)).toEqual([127, 0]);
  });

  it('never changes a pixel off the hole, whatever the model says', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 36, maxLength: 36 }),
        fc.integer({ min: 0, max: 255 }),
        (cells, level) => {
          const pending = { width: 6, height: 6, data: cells.slice() };
          const image = solidImage(6, 6, [33, 66, 99]);
          blendFill(
            image,
            {
              tile: {
                crop: { x: 0, y: 0, width: 6, height: 6 },
                cell: { x: 0, y: 0, width: 6, height: 6 },
              },
              output: flatOutput(4, [level, level, level]),
              side: 4,
            },
            { pending, weights: featherWeights(pending, 1) },
          );
          cells.forEach((cell, pixel) => {
            if (cell < 128)
              expect(
                Array.from(image.data.subarray(pixel * 4, pixel * 4 + 4)),
              ).toEqual([33, 66, 99, 255]);
          });
        },
      ),
    );
  });
});
