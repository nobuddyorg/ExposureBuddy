import { describe, expect, it } from 'vitest';

import { flatGray } from '../features/synthetic.test-support';
import { mulberry32 } from '../features/random';
import type { GrayImage } from '../types';
import {
  MAX_LONG_TILES,
  MAX_SHORT_TILES,
  SEARCH_RADIUS,
  SQUARE,
  TILE_MIN,
  chooseSquares,
  meshGrid,
  squareTexture,
} from './meshSquares';
import { smoothScene } from './meshScene.test-support';

/** Uniform noise of ±`amplitude` around mid-grey: texture in every direction, spread amplitude / √3. */
function noise(width: number, height: number, amplitude: number): GrayImage {
  const random = mulberry32(9);
  const data = Uint8Array.from(
    { length: width * height },
    () => 128 + Math.round((random() * 2 - 1) * amplitude),
  );
  return { width, height, data };
}

/** Columns that alternate between two levels every 3 pixels: gradient in x only. */
function stripes(width: number, height: number): GrayImage {
  const data = Uint8Array.from({ length: width * height }, (_, index) =>
    Math.floor((index % width) / 3) % 2 === 0 ? 40 : 200,
  );
  return { width, height, data };
}

describe('meshGrid', () => {
  it('cuts a side into tiles of at least TILE_MIN pixels, at least one', () => {
    expect(meshGrid({ width: 4 * TILE_MIN, height: 2 * TILE_MIN - 1 })).toEqual(
      { columns: 4, rows: 1 },
    );
    expect(meshGrid({ width: 10, height: 10 })).toEqual({
      columns: 1,
      rows: 1,
    });
  });

  it('stops at the most tiles along the long and the short edge, either way round', () => {
    expect(meshGrid({ width: 4000, height: 2252 })).toEqual({
      columns: MAX_LONG_TILES,
      rows: 35,
    });
    expect(meshGrid({ width: 2252, height: 4000 })).toEqual({
      columns: 35,
      rows: MAX_LONG_TILES,
    });
    expect(meshGrid({ width: 9000, height: 9000 })).toEqual({
      columns: MAX_LONG_TILES,
      rows: MAX_SHORT_TILES,
    });
  });
});

describe('squareTexture', () => {
  const at = { x: 1, y: 1 };

  it('is 0 for a flat square, one too faint and one textured in one direction only', () => {
    expect(squareTexture(flatGray(60, 60, 90), at)).toBe(0);
    // ±6 spreads by about 3.5 levels, under the 4 a square needs.
    expect(squareTexture(noise(60, 60, 6), at)).toBe(0);
    expect(squareTexture(stripes(60, 60), at)).toBe(0);
  });

  it('still counts a square whose weaker direction carries exactly a quarter of the stronger', () => {
    // 2·a(x) + a(y) with a = 0, 10, 10, 0 repeating: gradients ±20 across, ±10 down, never correlated over the square.
    const wave = [0, 10, 10, 0];
    const data = Uint8Array.from(
      { length: 48 * 48 },
      (_, index) =>
        2 * wave[(index % 48) % 4] + wave[Math.floor(index / 48) % 4],
    );
    expect(squareTexture({ width: 48, height: 48, data }, { x: 0, y: 0 })).toBe(
      100,
    );
  });

  it('is 0 for an edge with faint texture on it, whichever way the edge runs', () => {
    const across = stripes(60, 60);
    const faint = noise(60, 60, 10);
    const both = (image: GrayImage) => ({
      ...image,
      data: image.data.map((value, index) => value + faint.data[index] - 128),
    });
    const down: GrayImage = {
      ...across,
      data: across.data.map(
        (_, index) => across.data[(index % 60) * 60 + Math.floor(index / 60)],
      ),
    };
    expect(squareTexture(both(across), at)).toBe(0);
    expect(squareTexture(both(down), at)).toBe(0);
  });

  it('grows with the contrast of texture that runs every way', () => {
    const faint = squareTexture(noise(60, 60, 10), at);
    const strong = squareTexture(noise(60, 60, 40), at);
    expect(faint).toBeGreaterThan(0);
    expect(strong).toBeGreaterThan(10 * faint);
  });
});

describe('chooseSquares', () => {
  it('finds nothing to measure in a flat reference', () => {
    const squares = chooseSquares(flatGray(300, 200, 128));
    expect(squares).toMatchObject({ columns: 4, rows: 3 });
    expect(squares.places).toHaveLength(0);
    expect(squares.pixels).toHaveLength(0);
  });

  it('picks the most textured square of each tile, with its pixels, inside the search margin', () => {
    const reference = smoothScene({ width: 256, height: 192 });
    // A busier patch in the second tile wins it at its second candidate, 16 px on from the tile's start.
    const busy = noise(48, 48, 60);
    for (let y = 0; y < 48; y += 1)
      reference.data.set(
        busy.data.subarray(y * 48, y * 48 + 48),
        (10 + y) * 256 + 80,
      );
    // A busier patch at the third tile's first candidate wins it there.
    for (let y = 0; y < 48; y += 1)
      reference.data.set(
        busy.data.subarray(y * 48, y * 48 + 48),
        (10 + y) * 256 + 128,
      );
    // And the last tile is flat: it has none.
    for (let y = 128; y < 192; y += 1)
      reference.data.fill(77, y * 256 + 192, y * 256 + 256);
    const { columns, rows, places, pixels } = chooseSquares(reference);
    expect({ columns, rows }).toEqual({ columns: 4, rows: 3 });
    const count = places.length / 3;
    expect(count).toBeLessThan(columns * rows);
    expect(count).toBeGreaterThan((columns * rows) / 2);
    expect(pixels).toHaveLength(count * SQUARE * SQUARE);
    expect(Array.from(places.subarray(3, 6))).toEqual([80, 10, 1]);
    expect(Array.from(places.subarray(6, 9))).toEqual([128, 10, 2]);
    expect(places.at(-1)).toBeLessThan(columns * rows - 1);
    for (let square = 0; square < count; square += 1) {
      const [x, y, tile] = places.subarray(square * 3, square * 3 + 3);
      if (square > 0) expect(tile).toBeGreaterThan(places[square * 3 - 1]);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(SEARCH_RADIUS + 2);
      expect(x + SQUARE + SEARCH_RADIUS + 2).toBeLessThanOrEqual(256);
      expect(y + SQUARE + SEARCH_RADIUS + 2).toBeLessThanOrEqual(192);
      for (let row = 0; row < SQUARE; row += 1)
        expect(
          pixels.subarray(
            (square * SQUARE + row) * SQUARE,
            (square * SQUARE + row + 1) * SQUARE,
          ),
        ).toEqual(
          reference.data.subarray(
            (y + row) * 256 + x,
            (y + row) * 256 + x + SQUARE,
          ),
        );
    }
  });

  it('keeps the first of equally textured candidates', () => {
    // Noise repeating every 16 px, the candidates' spacing: every candidate of a tile looks alike.
    const tile = noise(16, 16, 60);
    const data = Uint8Array.from(
      { length: 192 * 128 },
      (_, index) =>
        tile.data[(Math.floor(index / 192) % 16) * 16 + ((index % 192) % 16)],
    );
    const { places } = chooseSquares({ width: 192, height: 128, data });
    expect(Array.from(places)).toEqual([
      10, 10, 0, 64, 10, 1, 128, 10, 2, 10, 64, 3, 64, 64, 4, 128, 64, 5,
    ]);
  });
});
