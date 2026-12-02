import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { seededRandom } from '../golden.test-support';
import type { GrayImage } from '../types';
import {
  MIN_CORRELATION,
  MIN_PATCH_SPREAD,
  MIN_STRUCTURE_RATIO,
  patchShift,
  regionResidual,
  structureRatio,
} from './patchShift';

function gray(
  width: number,
  height: number,
  valueAt: (x: number, y: number) => number,
): GrayImage {
  const data = new Uint8Array(width * height).map((_, at) =>
    Math.min(255, Math.round(valueAt(at % width, Math.floor(at / width)))),
  );
  return { width, height, data };
}

/** A smooth texture with structure in every direction, defined between pixels too, so it can be shifted by a fraction. */
const texture = (x: number, y: number) =>
  128 +
  50 * Math.sin(0.35 * x + 0.1 * y) +
  40 * Math.cos(0.27 * y - 0.13 * x) +
  20 * Math.sin(0.5 * x) * Math.cos(0.45 * y);

/** The texture seen after the scene moved by (dx, dy): what was at (x, y) is now at (x + dx, y + dy). */
const moved = (dx: number, dy: number) => (x: number, y: number) =>
  texture(x - dx, y - dy);

const SIZE = 40;
const reference = gray(SIZE, SIZE, texture);
const window = { x: 12, y: 12, size: 16, radius: 5 };

describe('patchShift', () => {
  it('finds a whole-pixel move to within a twentieth of a pixel', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -4, max: 4 }),
        fc.integer({ min: -4, max: 4 }),
        (dx, dy) => {
          const frame = gray(SIZE, SIZE, moved(dx, dy));
          const match = patchShift({ reference, frame }, window);
          expect(match.kind).toBe('matched');
          if (match.kind !== 'matched') return;
          expect(Math.abs(match.dx - dx)).toBeLessThan(0.05);
          expect(Math.abs(match.dy - dy)).toBeLessThan(0.05);
          expect(match.correlation).toBeGreaterThan(0.99);
        },
      ),
    );
  });

  it('finds a move by a fraction of a pixel to within a tenth', () => {
    const frame = gray(SIZE, SIZE, moved(1.3, -0.6));
    const match = patchShift({ reference, frame }, window);
    expect(match).toMatchObject({ kind: 'matched' });
    if (match.kind !== 'matched') return;
    expect(match.dx).toBeCloseTo(1.3, 1);
    expect(match.dy).toBeCloseTo(-0.6, 1);
  });

  it('finds the move in a frame of another brightness and contrast', () => {
    const dimmer = gray(
      SIZE,
      SIZE,
      (x, y) => 0.6 * moved(1.3, -0.6)(x, y) + 30,
    );
    const match = patchShift({ reference, frame: dimmer }, window);
    expect(match).toMatchObject({ kind: 'matched' });
    if (match.kind !== 'matched') return;
    expect(match.dx).toBeCloseTo(1.3, 1);
    expect(match.dy).toBeCloseTo(-0.6, 1);
  });

  it('finds a move across a texture whose edges run diagonally', () => {
    // Gradients in x and y go together here, so the step must solve the two directions jointly.
    const oblique = (x: number, y: number) =>
      128 +
      70 * Math.sin(0.3 * (x + 0.5 * y)) +
      50 * Math.cos(0.25 * (y - 0.3 * x));
    const tilted = gray(SIZE, SIZE, oblique);
    const frame = gray(SIZE, SIZE, (x, y) => oblique(x - 0.7, y + 1.4));
    const match = patchShift({ reference: tilted, frame }, window);
    expect(match).toMatchObject({ kind: 'matched' });
    if (match.kind !== 'matched') return;
    expect(match.dx).toBeCloseTo(0.7, 1);
    expect(match.dy).toBeCloseTo(-1.4, 1);
  });

  it('gives no fraction when the frame is the reference', () => {
    expect(patchShift({ reference, frame: reference }, window)).toEqual({
      kind: 'matched',
      dx: 0,
      dy: 0,
      correlation: 1,
    });
  });

  it('calls a move as far as the search reaches unmatched: the true one may lie beyond it', () => {
    const atRadius = gray(SIZE, SIZE, moved(5, 0));
    const belowIt = gray(SIZE, SIZE, moved(0, -4));
    const upwards = gray(SIZE, SIZE, moved(0, -5));
    const left = gray(SIZE, SIZE, moved(-5, 1));
    expect(patchShift({ reference, frame: atRadius }, window).kind).toBe(
      'unmatched',
    );
    expect(patchShift({ reference, frame: upwards }, window).kind).toBe(
      'unmatched',
    );
    expect(patchShift({ reference, frame: left }, window).kind).toBe(
      'unmatched',
    );
    expect(patchShift({ reference, frame: belowIt }, window).kind).toBe(
      'matched',
    );
  });

  it('calls a frame that shows something else unmatched', () => {
    const other = gray(
      SIZE,
      SIZE,
      (x, y) => ((x * 7919 + y * 104729) % 251) | 0,
    );
    expect(patchShift({ reference, frame: other }, window).kind).toBe(
      'unmatched',
    );
    const blank = gray(SIZE, SIZE, () => 90);
    expect(patchShift({ reference, frame: blank }, window).kind).toBe(
      'unmatched',
    );
  });

  it('calls stripes flat: they fit as well anywhere along their lines', () => {
    const stripes = gray(
      SIZE,
      SIZE,
      (x, y) => 128 + 60 * Math.sin(0.4 * (x + y)),
    );
    expect(patchShift({ reference: stripes, frame: stripes }, window)).toEqual({
      kind: 'flat',
    });
  });

  it(`calls a patch flat whose texture runs almost one way, below ${MIN_STRUCTURE_RATIO} of the other`, () => {
    // Its gradient is 3.4 % as strong across as along; the diagonal texture above, at 33 %, is matched.
    const nearlyStriped = (x: number, y: number) =>
      128 +
      70 * Math.sin(0.22 * (x + 0.8 * y)) +
      40 * Math.cos(0.18 * (x + 0.2 * y));
    const striped = gray(SIZE, SIZE, nearlyStriped);
    expect(patchShift({ reference: striped, frame: striped }, window)).toEqual({
      kind: 'flat',
    });
  });

  it(`keeps a match that correlates at exactly ${MIN_CORRELATION}`, () => {
    // Noise of ±9 around 128; inside the window's square the frame adds ±3 and ±5 that sum to 0 and are orthogonal to the noise,
    // with a mean square of 19, so the correlation there is 9 / √(81 + 19) = 0.9 exactly; anywhere else the noise does not line up.
    const random = seededRandom(11);
    const shuffled = <Item>(items: Item[]) =>
      items
        .map((item) => ({ item, key: random() }))
        .sort((left, right) => left.key - right.key)
        .map(({ item }) => item);
    const noise = Array.from({ length: SIZE * SIZE }, (): number =>
      random() < 0.5 ? 9 : -9,
    );
    const half = () =>
      shuffled(
        [3, -3, 5, -5].flatMap((step) =>
          Array<number>(Math.abs(step) === 3 ? 24 : 40).fill(step),
        ),
      );
    const signs = shuffled([
      ...Array<number>(128).fill(9),
      ...Array<number>(128).fill(-9),
    ]);
    const [plus, minus] = [half(), half()];
    const added = new Map<number, number>();
    signs.forEach((sign, index) => {
      const at =
        (window.y + Math.floor(index / 16)) * SIZE + window.x + (index % 16);
      noise[at] = sign;
      added.set(at, (sign > 0 ? plus : minus).pop() ?? 0);
    });
    const noisy = gray(SIZE, SIZE, (x, y) => 128 + noise[y * SIZE + x]);
    const frame = gray(
      SIZE,
      SIZE,
      (x, y) => 128 + noise[y * SIZE + x] + (added.get(y * SIZE + x) ?? 0),
    );
    expect(patchShift({ reference: noisy, frame }, window)).toMatchObject({
      kind: 'matched',
      correlation: MIN_CORRELATION,
    });
  });

  it(`calls a match unmatched below a correlation of ${MIN_CORRELATION}`, () => {
    // The texture plus a pattern of its own: the more of it, the weaker the best correlation.
    const veiled = (share: number) =>
      gray(
        SIZE,
        SIZE,
        (x, y) =>
          texture(x, y) * (1 - share) +
          share * (((x * 7 + y * 3) % 5) * 50 - 100 + 128),
      );
    const light = patchShift({ reference, frame: veiled(0.2) }, window);
    const heavy = patchShift({ reference, frame: veiled(0.45) }, window);
    expect(light.kind).toBe('matched');
    if (light.kind === 'matched')
      expect(light.correlation).toBeGreaterThan(MIN_CORRELATION);
    expect(heavy.kind).toBe('unmatched');
  });

  it(`calls a patch flat below a spread of ${MIN_PATCH_SPREAD} levels`, () => {
    // A checkerboard of 2-pixel squares, two levels d apart, spreads by exactly d / 2 over the window's square.
    const checker = (step: number) =>
      gray(SIZE, SIZE, (x, y) =>
        ((x >> 1) + (y >> 1)) % 2 === 0 ? 100 : 100 + step,
      );
    const flat = checker(2 * MIN_PATCH_SPREAD - 1);
    const textured = checker(2 * MIN_PATCH_SPREAD);
    expect(patchShift({ reference: flat, frame: flat }, window)).toEqual({
      kind: 'flat',
    });
    expect(
      patchShift({ reference: textured, frame: textured }, window).kind,
    ).not.toBe('flat');
  });

  it('calls a patch flat whose contrast lies only in its corners, where no gradient reaches', () => {
    // The window's square spans 12 to 27; its four corner pixels are bright and spread it by 18 levels.
    const corners = gray(SIZE, SIZE, (x, y) =>
      [12, 27].includes(x) && [12, 27].includes(y) ? 250 : 100,
    );
    expect(patchShift({ reference: corners, frame: corners }, window)).toEqual({
      kind: 'flat',
    });
  });

  it('refuses a window whose patch or search leaves the images', () => {
    expect(() =>
      patchShift({ reference, frame: reference }, { ...window, x: 30 }),
    ).toThrow(RangeError);
    // The patch fits, the search around it does not.
    expect(() =>
      patchShift({ reference, frame: reference }, { ...window, y: 4 }),
    ).toThrow(RangeError);
    expect(() =>
      patchShift(
        { reference, frame: reference },
        { ...window, x: 23, radius: 1 },
      ),
    ).not.toThrow();
    // Only the far side of the search leaves the frame.
    expect(() =>
      patchShift(
        { reference, frame: reference },
        { ...window, x: 23, radius: 2 },
      ),
    ).toThrow(RangeError);
  });
});

/** A bowl centred between pixels 19 and 20, `steepness` times as steep in y as in x; on 16 to 23 it stays below 256. */
const bowl = (steepness: number) =>
  gray(SIZE, SIZE, (x, y) => (2 * x - 39) ** 2 + steepness * (2 * y - 39) ** 2);
const bowlSquare = { x: 16, y: 16, size: 8 };

describe('structureRatio', () => {
  it('is 1 where the gradient points every way alike, over the square it is given', () => {
    expect(structureRatio(bowl(1), bowlSquare)).toBe(1);
    // Off centre the bowl's slopes no longer balance.
    expect(structureRatio(bowl(1), { ...bowlSquare, x: 15 })).toBeLessThan(1);
    expect(structureRatio(bowl(1), { ...bowlSquare, y: 17 })).toBeLessThan(1);
  });

  it('is the ratio of the gradient energies when they are uncorrelated: 1/4 for a bowl twice as steep one way', () => {
    expect(structureRatio(bowl(2), bowlSquare)).toBe(0.25);
  });

  it('is 0 for a ramp in any direction, and without any gradient', () => {
    expect(
      structureRatio(
        gray(SIZE, SIZE, (x) => 3 * x),
        bowlSquare,
      ),
    ).toBeCloseTo(0, 12);
    expect(
      structureRatio(
        gray(SIZE, SIZE, (x, y) => 3 * x + 4 * y),
        bowlSquare,
      ),
    ).toBeCloseTo(0, 12);
    expect(
      structureRatio(
        gray(SIZE, SIZE, (x, y) => 3 * x - 4 * y + 100),
        bowlSquare,
      ),
    ).toBeCloseTo(0, 12);
    expect(
      structureRatio(
        gray(SIZE, SIZE, () => 50),
        bowlSquare,
      ),
    ).toBeCloseTo(0, 12);
  });
});

describe(`patchShift at a structure ratio of exactly ${MIN_STRUCTURE_RATIO}`, () => {
  it('still matches the patch', () => {
    const square = bowl(2);
    expect(
      patchShift(
        { reference: square, frame: square },
        { ...bowlSquare, radius: 3 },
      ).kind,
    ).toBe('matched');
  });
});

describe('regionResidual', () => {
  const patch = { size: 16, radius: 4 };

  it('matches every patch a radius in from the edge, one patch apart, and measures how far each moved', () => {
    // 56 × 40, patches of 16, radius 4: columns at 4, 20, 36 and rows at 4, 20 fit, six patches.
    const wide = gray(56, 40, texture);
    const shifted = gray(56, 40, moved(2, -1));
    const residual = regionResidual({ reference: wide, frame: shifted }, patch);
    expect(residual.textured).toBe(6);
    expect(residual.distances).toHaveLength(6);
    residual.distances.forEach((distance) =>
      expect(distance).toBeCloseTo(Math.hypot(2, 1), 10),
    );
  });

  it('fits one patch more once the image grows by a patch', () => {
    const grown = gray(72, 41, texture);
    expect(
      regionResidual({ reference: grown, frame: grown }, patch).textured,
    ).toBe(4 * 2);
    const tight = gray(24, 24, texture);
    expect(
      regionResidual({ reference: tight, frame: tight }, patch).distances,
    ).toEqual([0]);
    const tooSmall = gray(23, 24, texture);
    expect(
      regionResidual({ reference: tooSmall, frame: tooSmall }, patch),
    ).toEqual({ distances: [], textured: 0 });
  });

  it('leaves flat patches out of the count, and unmatched ones out of the distances', () => {
    // The first column of patches is flat, so only the two to its right have texture; the frame is blank there.
    const halfFlat = gray(56, 24, (x, y) => (x < 20 ? 60 : texture(x, y)));
    const blankRight = gray(56, 24, (x) => (x < 20 ? 60 : 90));
    expect(
      regionResidual({ reference: halfFlat, frame: blankRight }, patch),
    ).toEqual({ distances: [], textured: 2 });
  });

  it('refuses a frame of another size', () => {
    expect(() =>
      regionResidual(
        { reference, frame: gray(SIZE, SIZE - 1, texture) },
        { size: 8, radius: 4 },
      ),
    ).toThrow('The reference and the frame must be the same size.');
    expect(() =>
      regionResidual(
        { reference, frame: gray(SIZE + 1, SIZE, texture) },
        { size: 8, radius: 4 },
      ),
    ).toThrow(RangeError);
  });
});
