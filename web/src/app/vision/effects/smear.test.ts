import { describe, expect, it } from 'vitest';

import { MAX_STAMPS, addSmear, emptySmearSum } from './smear';
import type { GrayImage, RgbaImage } from '../types';

const SIZE = { width: 40, height: 10 };

function frameOf(red: number, green = 0, blue = 0): RgbaImage {
  const data = new Uint8ClampedArray(SIZE.width * SIZE.height * 4);
  for (let pixel = 0; pixel < SIZE.width * SIZE.height; pixel += 1)
    data.set([red, green, blue, 255], pixel * 4);
  return { ...SIZE, data };
}

function dotAt(x: number, y: number, value = 255): GrayImage {
  const data = new Uint8Array(SIZE.width * SIZE.height);
  data[y * SIZE.width + x] = value;
  return { ...SIZE, data };
}

const at = (frame: RgbaImage, weight: GrayImage) => ({
  frame,
  weight,
  origin: { x: 0, y: 0 },
});

const coverageRow = (sum: ReturnType<typeof emptySmearSum>, y: number) =>
  Array.from(sum.coverage.slice(y * SIZE.width, (y + 1) * SIZE.width));

describe('addSmear', () => {
  it('puts a mover that goes nowhere where it is, once', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(200), dotAt(5, 3)), {
      dx: 0,
      dy: 0,
      centred: false,
    });
    expect(coverageRow(sum, 3).filter((value) => value > 0)).toEqual([1]);
    expect(sum.colour[(3 * SIZE.width + 5) * 3]).toBeCloseTo(200);
  });

  it('draws a streak from the mover to where it went, with the coverage spread evenly', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(100), dotAt(5, 3)), {
      dx: 9,
      dy: 0,
      centred: false,
    });
    const row = coverageRow(sum, 3);
    expect(row.slice(5, 15).every((value) => value > 0)).toBe(true);
    expect(
      row
        .slice(0, 5)
        .concat(row.slice(15))
        .every((v) => v === 0),
    ).toBe(true);
    expect(row.reduce((total, value) => total + value, 0)).toBeCloseTo(1);
  });

  it('follows a diagonal path', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(100), dotAt(5, 2)), {
      dx: 4,
      dy: 4,
      centred: false,
    });
    expect(sum.coverage[6 * SIZE.width + 9]).toBeGreaterThan(0);
  });

  it('spreads a centred path around the mover', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(100), dotAt(20, 3)), {
      dx: 10,
      dy: 0,
      centred: true,
    });
    const row = coverageRow(sum, 3);
    expect(row[15]).toBeGreaterThan(0);
    expect(row[25]).toBeGreaterThan(0);
    expect(row[14]).toBe(0);
    expect(row[26]).toBe(0);
  });

  it('takes a half-covered pixel at half strength and leaves out what is not covered', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(200), dotAt(5, 3, 128)), {
      dx: 0,
      dy: 0,
      centred: false,
    });
    expect(sum.coverage[3 * SIZE.width + 5]).toBeCloseTo(128 / 255);
    expect(sum.colour[(3 * SIZE.width + 5) * 3]).toBeCloseTo(200 * (128 / 255));
    expect(sum.coverage.reduce((total, value) => total + value, 0)).toBeCloseTo(
      128 / 255,
    );
  });

  it('lets a path run off the edge without writing outside', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(100), dotAt(38, 3)), {
      dx: 30,
      dy: 0,
      centred: false,
    });
    expect(coverageRow(sum, 3)[39]).toBeGreaterThan(0);
    expect(sum.coverage.length).toBe(SIZE.width * SIZE.height);
  });

  it('keeps a path that runs off the left or the right edge in its own row', () => {
    for (const [x, dx] of [
      [38, 30],
      [1, -30],
    ]) {
      const sum = emptySmearSum(SIZE);
      addSmear(sum, at(frameOf(100), dotAt(x, 3)), {
        dx,
        dy: 0,
        centred: false,
      });
      expect(coverageRow(sum, 2).every((value) => value === 0)).toBe(true);
      expect(coverageRow(sum, 4).every((value) => value === 0)).toBe(true);
      expect(
        sum.coverage.reduce((total, value) => total + value, 0),
      ).toBeCloseTo(2 / 31);
    }
  });

  it('takes a mover cut to its own rectangle from its place in the frame, and drops what leaves the picture on any side', () => {
    // Each pixel of the frame has a colour of its own: red its column, green its row.
    const frame = frameOf(0);
    for (let pixel = 0; pixel < SIZE.width * SIZE.height; pixel += 1)
      frame.data.set(
        [pixel % SIZE.width, Math.floor(pixel / SIZE.width)],
        pixel * 4,
      );
    const cut = {
      width: 3,
      height: 2,
      data: Uint8Array.of(0, 255, 0, 0, 0, 255),
    };
    // From (30, 6): column 31 of row 6 and column 32 of row 7.
    const mover = { frame, weight: cut, origin: { x: 30, y: 6 } };
    const targets = (dx: number, dy: number) => {
      const sum = emptySmearSum(SIZE);
      addSmear(sum, mover, { dx, dy, centred: false });
      const at = (x: number, y: number) => {
        const pixel = y * SIZE.width + x;
        return [...sum.colour.subarray(pixel * 3, pixel * 3 + 2)].map(
          Math.round,
        );
      };
      const total = sum.coverage.reduce((all, value) => all + value, 0);
      return { at, total };
    };
    const still = targets(0, 0);
    expect([still.at(31, 6), still.at(32, 7)]).toEqual([
      [31, 6],
      [32, 7],
    ]);
    expect(still.total).toBeCloseTo(2);
    // Copies one pixel apart: how many of the two pixels' own stay inside, going right, left, down and up.
    expect(targets(20, 0).total).toBeCloseTo((9 + 8) / 21);
    expect(targets(-39, 0).total).toBeCloseTo((32 + 33) / 40);
    expect(targets(0, 8).total).toBeCloseTo((4 + 3) / 9);
    expect(targets(0, -9).total).toBeCloseTo((7 + 8) / 10);
  });

  it('reads nothing of the frame where the weight is 0, not even past its last row', () => {
    const sum = emptySmearSum(SIZE);
    // The second row of the cut-out lies below the picture; the way up carries it back in.
    const weight = { width: 1, height: 2, data: Uint8Array.of(255, 0) };
    const mover = { frame: frameOf(100), weight, origin: { x: 4, y: 9 } };
    addSmear(sum, mover, { dx: 0, dy: -3, centred: false });
    expect(sum.colour.some(Number.isNaN)).toBe(false);
    expect(sum.colour[(7 * SIZE.width + 4) * 3]).toBeCloseTo(25);
  });

  it('adds each colour channel, weighted by its share of the streak, to its own place only', () => {
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frameOf(10, 20, 30), dotAt(5, 3)), {
      dx: 1,
      dy: 0,
      centred: false,
    });
    const expected = new Array(SIZE.width * SIZE.height * 3).fill(0);
    expected.splice((3 * SIZE.width + 5) * 3, 6, 5, 10, 15, 5, 10, 15);
    expect(Array.from(sum.colour)).toEqual(expected);
  });

  it('takes all three channels of a partly covered pixel from that pixel, at its share', () => {
    const frame = frameOf(200, 200, 200);
    frame.data.set([40, 80, 120], (3 * SIZE.width + 5) * 4);
    const sum = emptySmearSum(SIZE);
    addSmear(sum, at(frame, dotAt(5, 3, 51)), { dx: 0, dy: 0, centred: false });
    const first = (3 * SIZE.width + 5) * 3;
    const colour = Array.from(sum.colour.subarray(first, first + 3));
    [8, 16, 24].forEach((value, channel) =>
      expect(colour[channel]).toBeCloseTo(value, 4),
    );
  });

  it('caps the copies of a very long path', () => {
    const sum = emptySmearSum({ width: 5000, height: 1 });
    const data = new Uint8Array(5000);
    data[0] = 255;
    addSmear(
      sum,
      at(
        { width: 5000, height: 1, data: new Uint8ClampedArray(5000 * 4) },
        { width: 5000, height: 1, data },
      ),
      { dx: 4000, dy: 0, centred: false },
    );
    const stamped = Array.from(sum.coverage).filter((value) => value > 0);
    expect(stamped.length).toBe(MAX_STAMPS);
  });
});
