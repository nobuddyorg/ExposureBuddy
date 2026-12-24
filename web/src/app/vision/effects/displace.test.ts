import { describe, expect, it } from 'vitest';

import { displaceLayer, type RowOffsets } from './displace';
import { emptyLayer, type Layer } from './layer';

const WHOLE = (layer: Layer) => ({
  x: 0,
  y: 0,
  width: layer.width,
  height: layer.height,
});
/** The same offset for every pixel. */
const everywhere =
  (x: number, y: number) => (_: number, offsets: RowOffsets) => {
    offsets.x.fill(x);
    offsets.y.fill(y);
  };
const alphaOf = (layer: Layer, x: number, y: number) =>
  layer.data[(y * layer.width + x) * 4 + 3];

function impulse(width: number, height: number, x: number, y: number): Layer {
  const layer = emptyLayer(width, height);
  layer.data.set([10, 20, 30, 100], (y * width + x) * 4);
  return layer;
}

describe('displaceLayer', () => {
  it('copies the layer when nothing is displaced', () => {
    const layer = impulse(5, 5, 2, 2);
    const same = displaceLayer(layer, WHOLE(layer), everywhere(0, 0));
    expect(same.data).toEqual(layer.data);
    expect(same.data).not.toBe(layer.data);
  });

  it('moves content opposite to the offset, whole pixels at a time', () => {
    const layer = impulse(7, 7, 4, 3);
    const moved = displaceLayer(layer, WHOLE(layer), everywhere(2, 1));
    expect(alphaOf(moved, 2, 2)).toBe(100);
    expect(alphaOf(moved, 4, 3)).toBe(0);
    expect(
      Array.from(moved.data.subarray((2 * 7 + 2) * 4, (2 * 7 + 2) * 4 + 3)),
    ).toEqual([10, 20, 30]);
  });

  it('interpolates between pixels for a fractional offset', () => {
    const layer = impulse(5, 1, 2, 0);
    const half = displaceLayer(layer, WHOLE(layer), everywhere(0.5, 0));
    expect(alphaOf(half, 1, 0)).toBeCloseTo(50);
    expect(alphaOf(half, 2, 0)).toBeCloseTo(50);
    const down = displaceLayer(
      impulse(1, 5, 0, 2),
      { x: 0, y: 0, width: 1, height: 5 },
      everywhere(0, 0.25),
    );
    expect(alphaOf(down, 0, 1)).toBeCloseTo(25);
    expect(alphaOf(down, 0, 2)).toBeCloseTo(75);
  });

  it('asks for the offsets of each row of the region, one per column, in image coordinates', () => {
    const layer = impulse(6, 4, 4, 2);
    const asked: number[] = [];
    const moved = displaceLayer(
      layer,
      { x: 2, y: 1, width: 3, height: 2 },
      (y, offsets) => {
        asked.push(y);
        expect(offsets.x.length).toBe(3);
        offsets.x.set([y, 1, 0]);
        offsets.y.fill(2 - y);
      },
    );
    expect(asked).toEqual([1, 2]);
    // Row 1 reads row 2 one to the right (its first two columns), row 2 reads itself.
    expect(alphaOf(moved, 3, 1)).toBe(100);
    expect(alphaOf(moved, 2, 2)).toBe(100);
    expect(alphaOf(moved, 2, 1)).toBe(0);
  });

  it('replicates the edge when an offset points outside the image', () => {
    const layer = emptyLayer(3, 3);
    layer.data.fill(40);
    const moved = displaceLayer(layer, WHOLE(layer), everywhere(-50, 90));
    expect(moved.data.every((value) => value === 40)).toBe(true);
  });

  it('replicates the last column and row when an offset points past them, on a layer that is not flat', () => {
    const layer = emptyLayer(3, 2);
    for (let pixel = 0; pixel < 6; pixel += 1)
      layer.data[pixel * 4 + 3] = pixel * 10;
    const moved = displaceLayer(layer, WHOLE(layer), everywhere(50, 50));
    expect(alphaOf(moved, 0, 0)).toBe(50);
    expect(alphaOf(moved, 2, 1)).toBe(50);
  });

  it('interpolates bilinearly between all four neighbours', () => {
    const layer = emptyLayer(2, 2);
    [10, 20, 30, 50].forEach((value, pixel) => {
      layer.data[pixel * 4 + 3] = value;
    });
    const half = displaceLayer(layer, WHOLE(layer), everywhere(0.5, 0.5));
    expect(alphaOf(half, 0, 0)).toBeCloseTo(27.5);
    const skew = displaceLayer(layer, WHOLE(layer), everywhere(0.25, 0.75));
    // Top row 10 → 20 at 0.25 = 12.5; bottom row 30 → 50 at 0.25 = 35; between them at 0.75 = 29.375.
    expect(alphaOf(skew, 0, 0)).toBeCloseTo(29.375);
  });

  it('writes nothing outside the region, on any side of it', () => {
    const layer = emptyLayer(5, 5);
    layer.data.fill(40);
    const region = { x: 1, y: 1, width: 2, height: 2 };
    const moved = displaceLayer(layer, region, everywhere(0, 0));
    const inside = new Set([6, 7, 11, 12]);
    expect(Array.from(moved.data)).toEqual(
      Array.from(moved.data, (_, at) =>
        inside.has(Math.floor(at / 4)) ? 40 : 0,
      ),
    );
  });
});
