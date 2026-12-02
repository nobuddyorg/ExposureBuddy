import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import type { GrayImage, Rect, RgbaImage } from '../types';
import { moverShadows } from './moverShadows';

const W = 20;
const H = 10;
const LIT = solidImage(W, H, [200, 200, 200]);
const MOVER: Rect = { x: 2, y: 2, width: 2, height: 6 };
const SHADOW: Rect = { x: 4, y: 6, width: 6, height: 2 };
const movers = rectMask(W, H, MOVER);

function shadowsOf(
  frame: RgbaImage,
  options: { background?: RgbaImage; mask?: GrayImage; reach?: number } = {},
): GrayImage {
  return moverShadows({
    frame,
    background: options.background ?? LIT,
    movers: options.mask ?? movers,
    reach: options.reach ?? 50,
  });
}

/** The marked pixels as `x,y`, in reading order. */
function marked(mask: GrayImage): string[] {
  return [...mask.data.entries()]
    .filter(([, value]) => value === 255)
    .map(
      ([pixel]) => `${pixel % mask.width},${Math.floor(pixel / mask.width)}`,
    );
}

function pixelsOf(rect: Rect): string[] {
  const pixels: string[] = [];
  for (let y = rect.y; y < rect.y + rect.height; y += 1)
    for (let x = rect.x; x < rect.x + rect.width; x += 1)
      pixels.push(`${x},${y}`);
  return pixels;
}

/** Whether every pixel of `shadows` is reached from `movers` through shadow pixels, four-connected. */
function joinedToMovers(movers: GrayImage, shadows: GrayImage): boolean {
  const { width } = movers;
  const reached = Uint8Array.from(movers.data, (value) => (value ? 1 : 0));
  const queue = [...reached.keys()].filter((pixel) => reached[pixel] === 1);
  while (queue.length > 0) {
    const pixel = queue.pop() as number;
    const x = pixel % width;
    const around = [pixel - width, pixel + width];
    if (x > 0) around.push(pixel - 1);
    if (x < width - 1) around.push(pixel + 1);
    for (const next of around) {
      if (shadows.data[next] !== 255 || reached[next] === 1) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }
  return shadows.data.every(
    (value, pixel) => value === 0 || reached[pixel] === 1,
  );
}

describe('moverShadows', () => {
  it('marks the dark region joined to a mover, and nothing of the mover itself', () => {
    const frame = withRect(LIT, SHADOW, [100, 100, 100]);
    const shadows = shadowsOf(frame);
    expect(marked(shadows)).toEqual(pixelsOf(SHADOW));
    expect(shadows).toMatchObject({ width: W, height: H });
  });

  it('leaves a dark region that no mover touches', () => {
    const detached = { x: 12, y: 2, width: 3, height: 2 };
    expect(marked(shadowsOf(withRect(LIT, detached, [100, 100, 100])))).toEqual(
      [],
    );
  });

  it('follows a shadow no further than `reach` steps from the mover', () => {
    const frame = withRect(LIT, SHADOW, [100, 100, 100]);
    expect(marked(shadowsOf(frame, { reach: 3 }))).toEqual(
      pixelsOf({ x: 4, y: 6, width: 3, height: 2 }),
    );
    expect(marked(shadowsOf(frame, { reach: 0 }))).toEqual([]);
  });

  it('counts steps along the shadow, not straight lines', () => {
    // An L: along row 8 under the mover's foot, then up column 9; reach 11 stops one short of its top, 6 px from the mover.
    const below = { x: 2, y: 8, width: 8, height: 1 };
    const up = { x: 9, y: 3, width: 1, height: 5 };
    const frame = withRect(
      withRect(LIT, below, [90, 90, 90]),
      up,
      [90, 90, 90],
    );
    const shadows = marked(shadowsOf(frame, { reach: 11 }));
    expect(shadows).toContain('9,4');
    expect(shadows).not.toContain('9,3');
  });

  it('needs the background darker by 12 levels', () => {
    const dim = solidImage(W, H, [60, 60, 60]);
    const at = (value: number) =>
      marked(
        shadowsOf(withRect(dim, SHADOW, [value, value, value]), {
          background: dim,
        }),
      );
    expect(at(48)).toEqual(pixelsOf(SHADOW));
    expect(at(49)).toEqual([]);
  });

  it('needs the pixel at 85 % of the background or below', () => {
    const at = (value: number) =>
      marked(shadowsOf(withRect(LIT, SHADOW, [value, value, value])));
    expect(at(170)).toEqual(pixelsOf(SHADOW));
    expect(at(171)).toEqual([]);
  });

  it('weighs the channels as luma does', () => {
    const background = solidImage(W, H, [50, 50, 150]);
    const at = (color: readonly [number, number, number]) =>
      marked(shadowsOf(withRect(background, SHADOW, color), { background }));
    expect(at([9, 50, 150])).toEqual(pixelsOf(SHADOW));
    expect(at([10, 50, 150])).toEqual([]);
    expect(at([50, 29, 150])).toEqual(pixelsOf(SHADOW));
    expect(at([50, 30, 150])).toEqual([]);
    expect(at([50, 50, 44])).toEqual(pixelsOf(SHADOW));
    expect(at([50, 50, 45])).toEqual([]);
  });

  it('takes a mask value of 128 as a mover and 127 as not', () => {
    const frame = withRect(LIT, SHADOW, [100, 100, 100]);
    const level = (value: number): GrayImage => ({
      ...movers,
      data: movers.data.map((marked) => (marked ? value : 0)),
    });
    expect(marked(shadowsOf(frame, { mask: level(128) }))).toEqual(
      pixelsOf(SHADOW),
    );
    expect(marked(shadowsOf(frame, { mask: level(127) }))).toEqual([]);
  });

  it('does not wrap from one row’s end to the next row’s start', () => {
    const narrow = solidImage(5, 3, [200, 200, 200]);
    const atEnd = rectMask(5, 3, { x: 4, y: 0, width: 1, height: 1 });
    const darkStart = withRect(
      narrow,
      { x: 0, y: 1, width: 1, height: 1 },
      [50, 50, 50],
    );
    expect(
      marked(
        moverShadows({
          frame: darkStart,
          background: narrow,
          movers: atEnd,
          reach: 5,
        }),
      ),
    ).toEqual([]);
    const atStart = rectMask(5, 3, { x: 0, y: 1, width: 1, height: 1 });
    const darkEnd = withRect(
      narrow,
      { x: 4, y: 0, width: 1, height: 1 },
      [50, 50, 50],
    );
    expect(
      marked(
        moverShadows({
          frame: darkEnd,
          background: narrow,
          movers: atStart,
          reach: 5,
        }),
      ),
    ).toEqual([]);
  });

  it('looks for no neighbour beyond the left or right edge', () => {
    // Pixel 1 is dark and joined to no mover; a step off either edge must not land on it.
    const narrow = solidImage(5, 4, [200, 200, 200]);
    const darkSecond = withRect(
      narrow,
      { x: 1, y: 0, width: 1, height: 1 },
      [50, 50, 50],
    );
    for (const x of [0, 4]) {
      const atEdge = rectMask(5, 4, { x, y: 2, width: 1, height: 1 });
      expect(
        marked(
          moverShadows({
            frame: darkSecond,
            background: narrow,
            movers: atEdge,
            reach: 5,
          }),
        ),
      ).toEqual([]);
    }
  });

  it('follows a shadow up, down, left and right, to the image’s edges', () => {
    const dark = withRect(
      LIT,
      { x: 0, y: 0, width: W, height: H },
      [90, 90, 90],
    );
    const centre = rectMask(W, H, { x: 10, y: 5, width: 1, height: 1 });
    expect(marked(shadowsOf(dark, { mask: centre })).length).toBe(W * H - 1);
  });

  it('marks only darker pixels, each joined to a mover', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 255 }), {
          minLength: 48,
          maxLength: 48,
        }),
        fc.array(fc.boolean(), { minLength: 48, maxLength: 48 }),
        (values, moverFlags) => {
          const frame = solidImage(8, 6, [0, 0, 0]);
          values.forEach((value, pixel) =>
            frame.data.fill(value, pixel * 4, pixel * 4 + 3),
          );
          const background = solidImage(8, 6, [128, 128, 128]);
          const mask: GrayImage = {
            width: 8,
            height: 6,
            data: Uint8Array.from(moverFlags, (flag) => (flag ? 255 : 0)),
          };
          const shadows = moverShadows({
            frame,
            background,
            movers: mask,
            reach: 4,
          });
          shadows.data.forEach((value, pixel) => {
            if (value === 0) return;
            expect(mask.data[pixel]).toBe(0);
            expect(values[pixel]).toBeLessThanOrEqual(108);
          });
          expect(joinedToMovers(mask, shadows)).toBe(true);
          const shorter = moverShadows({
            frame,
            background,
            movers: mask,
            reach: 3,
          });
          shorter.data.forEach((value, pixel) => {
            if (value !== 0) expect(shadows.data[pixel]).toBe(255);
          });
        },
      ),
    );
  });

  it('marks nothing where the frame is the background', () => {
    expect(marked(shadowsOf(LIT))).toEqual([]);
  });
});
