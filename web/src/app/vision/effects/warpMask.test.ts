import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  applyHomography,
  identityHomography,
  invertHomography,
} from '../geometry/homography';
import type { GrayImage, Homography } from '../types';
import { unionMask } from './instances';
import type { InstanceMask } from './instanceMask';
import { placedPixels, warpMask } from './warpMask';

function maskOf(
  width: number,
  height: number,
  set: [number, number][],
): GrayImage {
  const data = new Uint8Array(width * height);
  set.forEach(([x, y]) => {
    data[y * width + x] = 255;
  });
  return { width, height, data };
}

const setPixels = (mask: GrayImage): [number, number][] =>
  [...mask.data.entries()]
    .filter(([, value]) => value > 0)
    .map(([index]) => [index % mask.width, Math.floor(index / mask.width)]);

const translation = (dx: number, dy: number): Homography =>
  Float64Array.from([1, 0, dx, 0, 1, dy, 0, 0, 1]);

describe('warpMask', () => {
  it('leaves the mask as it is for the identity', () => {
    const mask = maskOf(6, 4, [
      [1, 1],
      [4, 2],
    ]);
    expect(warpMask(mask, identityHomography())).toEqual(mask);
  });

  it('moves a set pixel by a translation, in x and in y', () => {
    const mask = maskOf(8, 6, [[2, 1]]);
    expect(setPixels(warpMask(mask, translation(3, 2)))).toEqual([[5, 3]]);
  });

  it('drops what moves out of the frame and leaves what comes in empty', () => {
    const mask = maskOf(5, 5, [
      [4, 4],
      [0, 0],
    ]);
    expect(setPixels(warpMask(mask, translation(1, 0)))).toEqual([[1, 0]]);
    expect(setPixels(warpMask(mask, translation(-1, -1)))).toEqual([[3, 3]]);
  });

  it('drops what leaves past the right edge instead of wrapping it into the row above', () => {
    const mask = maskOf(5, 5, [[0, 2]]);
    expect(setPixels(warpMask(mask, translation(-1, 0)))).toEqual([]);
  });

  it('samples a perspective warp at the nearest source pixel', () => {
    const targetToSource = Float64Array.from([
      1, 0.2, 0, 0.1, 1, 0, 0.02, 0.03, 1,
    ]);
    const homography = invertHomography(targetToSource);
    expect(homography).not.toBeNull();
    if (homography === null) return;
    const size = 12;
    const mask: GrayImage = {
      width: size,
      height: size,
      data: Uint8Array.from({ length: size * size }, (_, index) => index + 1),
    };
    const warped = warpMask(mask, homography);
    let inside = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const source = applyHomography(targetToSource, { x, y });
        const sourceX = Math.round(source.x);
        const sourceY = Math.round(source.y);
        const within =
          sourceX >= 0 && sourceX < size && sourceY >= 0 && sourceY < size;
        if (within) inside += 1;
        const expected = within ? mask.data[sourceY * size + sourceX] : 0;
        expect(warped.data[y * size + x]).toBe(expected);
      }
    }
    expect(inside).toBeGreaterThan(50);
  });

  it('keeps the size and never changes the values it copies', () => {
    const mask: GrayImage = {
      width: 3,
      height: 2,
      data: Uint8Array.from([0, 90, 200, 255, 5, 128]),
    };
    const moved = warpMask(mask, translation(1, 0));
    expect([moved.width, moved.height]).toEqual([3, 2]);
    expect([...moved.data]).toEqual([0, 0, 90, 0, 255, 5]);
  });

  it('is undone by the inverse translation, for what stays inside', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -3, max: 3 }),
        fc.integer({ min: -3, max: 3 }),
        (dx, dy) => {
          const mask = maskOf(12, 12, [
            [5, 5],
            [6, 6],
          ]);
          const there = warpMask(mask, translation(dx, dy));
          expect(warpMask(there, translation(-dx, -dy))).toEqual(mask);
        },
      ),
    );
  });

  it('rejects a singular homography', () => {
    expect(() => warpMask(maskOf(2, 2, []), new Float64Array(9))).toThrow(
      /singular/,
    );
  });
});

describe('placedPixels', () => {
  const W = 30;
  const H = 20;
  /** An instance over `bounds` with every third pixel left out, so the holes show too. */
  const instanceOver = (bounds: InstanceMask['bounds']): InstanceMask => ({
    bounds,
    data: Uint8Array.from({ length: bounds.width * bounds.height }, (_, at) =>
      at % 3 === 1 ? 0 : 255,
    ),
    score: 0.5,
  });
  const warped = (instance: InstanceMask, homography: Homography) =>
    [
      ...warpMask(
        unionMask({ width: W, height: H, instances: [instance] }),
        homography,
      ).data.entries(),
    ]
      .filter(([, value]) => value > 0)
      .map(([pixel]) => pixel);

  it('is the identity for the identity: the set pixels of the instance, in reading order', () => {
    const instance = instanceOver({ x: 2, y: 3, width: 3, height: 2 });
    expect(
      placedPixels(instance, identityHomography(), { width: W, height: H }),
    ).toEqual([3 * W + 2, 3 * W + 4, 4 * W + 2, 4 * W + 4]);
  });

  it('moves by a translation and leaves out what falls off the image', () => {
    const instance = instanceOver({ x: 0, y: 0, width: 3, height: 1 });
    expect(
      placedPixels(instance, translation(W - 2, 1), { width: W, height: H }),
    ).toEqual([1 * W + W - 2]);
  });

  const centre = 24;
  const size = { width: 2 * centre, height: 2 * centre };
  // Turned and scaled about the image's centre, so a small instance near it stays inside and every edge of it counts.
  const turned = ({ angle = 0, scale = 1, tiltX = 0, tiltY = 0 }) => {
    const cos = scale * Math.cos(angle);
    const sin = scale * Math.sin(angle);
    return Float64Array.from([
      cos,
      -sin,
      centre - cos * centre + sin * centre,
      sin,
      cos,
      centre - sin * centre - cos * centre,
      tiltX,
      tiltY,
      1,
    ]);
  };
  const warpedIn = (placed: InstanceMask, move: Homography) =>
    [
      ...warpMask(
        unionMask({ ...size, instances: [placed] }),
        move,
      ).data.entries(),
    ]
      .filter(([, value]) => value > 0)
      .map(([pixel]) => pixel);

  it('reaches every target an enlarged, turned instance rounds onto, at each corner of its box', () => {
    const square: InstanceMask = {
      bounds: { x: 22, y: 22, width: 2, height: 2 },
      data: new Uint8Array(4).fill(255),
      score: 0.5,
    };
    for (const angle of [-2.6, -2.2]) {
      const move = turned({ angle, scale: 2.5 });
      expect(placedPixels(square, move, size)).toEqual(warpedIn(square, move));
    }
  });

  it('marks exactly the pixels warpMask marks, under any sane camera move', () => {
    const homography = fc
      .record({
        angle: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        scale: fc.double({ min: 0.6, max: 2.5, noNaN: true }),
        tiltX: fc.double({ min: -0.002, max: 0.002, noNaN: true }),
        tiltY: fc.double({ min: -0.002, max: 0.002, noNaN: true }),
      })
      .map(turned);
    const instance = fc
      .record({
        x: fc.integer({ min: 18, max: 24 }),
        y: fc.integer({ min: 18, max: 24 }),
        width: fc.integer({ min: 1, max: 5 }),
        height: fc.integer({ min: 1, max: 5 }),
        solid: fc.boolean(),
      })
      .map(({ solid, ...bounds }) =>
        solid
          ? {
              bounds,
              data: new Uint8Array(bounds.width * bounds.height).fill(255),
              score: 0.5,
            }
          : instanceOver(bounds),
      );
    fc.assert(
      fc.property(instance, homography, (placed, move) => {
        expect(placedPixels(placed, move, size)).toEqual(
          warpedIn(placed, move),
        );
      }),
      { numRuns: 1000 },
    );
  });

  it('leaves out what a move takes off the image, on every side', () => {
    const instance = instanceOver({ x: 0, y: 0, width: 3, height: 3 });
    expect(warped(instance, translation(-1, -1))).toEqual(
      placedPixels(instance, translation(-1, -1), { width: W, height: H }),
    );
    expect(
      placedPixels(instance, translation(W - 1, H - 1), {
        width: W,
        height: H,
      }),
    ).toEqual([(H - 1) * W + W - 1]);
  });

  it('throws for a singular homography', () => {
    const instance = instanceOver({ x: 0, y: 0, width: 1, height: 1 });
    expect(() =>
      placedPixels(instance, new Float64Array(9), { width: W, height: H }),
    ).toThrow('singular');
  });
});
