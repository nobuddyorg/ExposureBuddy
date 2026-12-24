import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { flatGray } from '../features/synthetic.test-support';
import { translationHomography } from '../geometry/homography.test-support';
import { mulberry32 } from '../features/random';
import {
  applyHomography,
  identityHomography,
  invertHomography,
} from '../geometry/homography';
import type { GrayImage } from '../types';
import { SEARCH_RADIUS, SQUARE } from './meshSquares';
import { smoothScene } from './meshScene.test-support';
import { squareShift, warpedGray } from './squareShift';

const SIZE = { width: 120, height: 100 };
const AT = { x: 36, y: 26 };
const reference = smoothScene(SIZE);

/** The reference's square at AT. */
function squareOf(image: GrayImage) {
  const pixels = new Uint8Array(SQUARE * SQUARE);
  for (let row = 0; row < SQUARE; row += 1)
    pixels.set(
      image.data.subarray(
        (AT.y + row) * image.width + AT.x,
        (AT.y + row) * image.width + AT.x + SQUARE,
      ),
      row * SQUARE,
    );
  return { ...AT, pixels };
}

/** The scene moved so that it shows at (x + dx, y + dy) of the frame what the reference shows at (x, y). */
function moved(dx: number, dy: number, exposure = { gain: 1, offset: 0 }) {
  return smoothScene(SIZE, {
    toScene: (x, y) => [x - dx, y - dy],
    ...exposure,
  });
}

describe('warpedGray', () => {
  const tiny: GrayImage = {
    width: 3,
    height: 2,
    data: Uint8Array.of(10, 20, 40, 50, 60, 100),
  };

  it('reads the frame bilinearly through the homography', () => {
    const frame = warpedGray(tiny, identityHomography());
    expect(frame(1, 1)).toBe(60);
    expect(frame(2, 0)).toBe(40);
    expect(frame(0.5, 0)).toBe(15);
    expect(frame(1.5, 0.5)).toBe((20 + 40 + 60 + 100) / 4);
    // The frame moved right by one: the reference's (2, 0) is the frame's (1, 0).
    expect(warpedGray(tiny, translationHomography(1, 0))(2, 0)).toBe(20);
  });

  it('holds the edge values beyond the frame', () => {
    const frame = warpedGray(tiny, identityHomography());
    expect(frame(-3, -1)).toBe(10);
    expect(frame(7, 0.5)).toBe(70);
    expect(frame(2, 9)).toBe(100);
  });

  it('reads through any homography, perspective included', () => {
    // A ramp is reproduced exactly by bilinear reading, so the value tells where it read.
    const ramp: GrayImage = {
      width: 40,
      height: 40,
      data: Uint8Array.from(
        { length: 1600 },
        (_, index) => 4 * (index % 40) + 2 * Math.floor(index / 40),
      ),
    };
    const homography = Float64Array.of(
      1.02,
      0.05,
      2,
      -0.04,
      0.97,
      1.5,
      0.0006,
      -0.0004,
      1,
    );
    const inverse = invertHomography(homography);
    if (!inverse) throw new Error('invertible by construction');
    const frame = warpedGray(ramp, homography);
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 30, noNaN: true }),
        fc.double({ min: 5, max: 30, noNaN: true }),
        (x, y) => {
          const source = applyHomography(inverse, { x, y });
          expect(frame(x, y)).toBeCloseTo(4 * source.x + 2 * source.y, 6);
        },
      ),
    );
  });

  it('refuses a singular homography', () => {
    expect(() => warpedGray(tiny, new Float64Array(9))).toThrow('singular');
  });
});

describe('squareShift', () => {
  const square = squareOf(reference);
  const shiftIn = (frame: GrayImage) =>
    squareShift(warpedGray(frame, identityHomography()), square);

  it('finds an unmoved square where it was', () => {
    const shift = shiftIn(reference);
    if (shift.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(shift.dx)).toBeLessThan(1e-9);
    expect(Math.abs(shift.dy)).toBeLessThan(1e-9);
  });

  it('recovers a known sub-pixel shift to a twentieth of a pixel', () => {
    const shift = shiftIn(moved(2.3, -1.6));
    expect(shift.kind).toBe('matched');
    if (shift.kind !== 'matched') return;
    expect(Math.abs(shift.dx - 2.3)).toBeLessThan(0.05);
    expect(Math.abs(shift.dy + 1.6)).toBeLessThan(0.05);
  });

  it('finds a whole shift up to the last place inside the search’s edge, either way', () => {
    const last = SEARCH_RADIUS - 1;
    for (const [dx, dy] of [
      [last, last],
      [-last, last],
      [last, -last],
    ]) {
      const shift = shiftIn(moved(dx, dy));
      if (shift.kind !== 'matched') throw new Error('not matched');
      expect(Math.abs(shift.dx - dx)).toBeLessThan(0.05);
      expect(Math.abs(shift.dy - dy)).toBeLessThan(0.05);
    }
  });

  it('is blind to the exposure', () => {
    const shift = shiftIn(moved(-3.4, 0.7, { gain: 0.7, offset: 25 }));
    if (shift.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(shift.dx + 3.4)).toBeLessThan(0.05);
    expect(Math.abs(shift.dy - 0.7)).toBeLessThan(0.05);
  });

  it('recovers a sub-pixel shift in a scene whose texture runs on the diagonal', () => {
    // Sheared, so the gradients across and down go together: the step must solve for both at once.
    const sheared = (dx: number, dy: number) =>
      smoothScene(SIZE, {
        toScene: (x, y) => [x - dx + 0.9 * (y - dy), (y - dy) / 3],
      });
    const diagonal = sheared(0, 0);
    const shift = squareShift(
      warpedGray(sheared(1.4, -0.6), identityHomography()),
      squareOf(diagonal),
    );
    if (shift.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(shift.dx - 1.4)).toBeLessThan(0.05);
    expect(Math.abs(shift.dy + 0.6)).toBeLessThan(0.05);
  });

  it('finds the shift through the homography too', () => {
    const frame = moved(4, 0);
    const shift = squareShift(
      warpedGray(frame, translationHomography(-1.5, 2)),
      square,
    );
    if (shift.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(shift.dx - 2.5)).toBeLessThan(0.05);
    expect(Math.abs(shift.dy - 2)).toBeLessThan(0.05);
  });

  it('loses the square in a flat frame, an unrelated one, or beyond the search', () => {
    expect(shiftIn(flatGray(SIZE.width, SIZE.height, 90))).toEqual({
      kind: 'lost',
    });
    const other = smoothScene(SIZE, { toScene: (x, y) => [y + 300, x] });
    expect(shiftIn(other)).toEqual({ kind: 'lost' });
    expect(shiftIn(moved(SEARCH_RADIUS + 3, 0))).toEqual({ kind: 'lost' });
    expect(shiftIn(moved(0, -SEARCH_RADIUS))).toEqual({ kind: 'lost' });
  });

  it('loses a square whose best whole shift lies on the search’s edge, even a fraction inside it', () => {
    const inside = SEARCH_RADIUS - 0.2;
    expect(shiftIn(moved(inside, 0))).toEqual({ kind: 'lost' });
    expect(shiftIn(moved(0, inside))).toEqual({ kind: 'lost' });
  });

  /** The reference with uniform noise of ±`amplitude`: the square's spread is 26 levels, so 10 correlates 0.98 and 40 0.76. */
  const noisy = (amplitude: number): GrayImage => {
    const random = mulberry32(3);
    return {
      ...reference,
      data: reference.data.map((value) =>
        Math.round(value + (random() * 2 - 1) * amplitude),
      ),
    };
  };

  it('loses a square that correlates under 0.9, and keeps one above', () => {
    expect(shiftIn(noisy(40))).toEqual({ kind: 'lost' });
    const kept = shiftIn(noisy(10));
    if (kept.kind !== 'matched') throw new Error('not matched');
    expect(Math.hypot(kept.dx, kept.dy)).toBeLessThan(0.2);
  });

  /** A frame that shows `window` while the search reads its window, then `steps[k]` to the k-th sub-pixel step (the last one beyond). */
  const stepping = (window: GrayImage, steps: readonly GrayImage[]) => {
    const span = SQUARE + 2 * SEARCH_RADIUS;
    const stepReads = (SQUARE + 2) * (SQUARE + 2);
    const frames = [window, ...steps].map((frame) =>
      warpedGray(frame, identityHomography()),
    );
    let reads = 0;
    return (x: number, y: number) => {
      reads += 1;
      const step =
        reads <= span * span
          ? 0
          : 1 + Math.floor((reads - span * span - 1) / stepReads);
      return frames[Math.min(step, frames.length - 1)](x, y);
    };
  };

  it('stops refining once a step settles', () => {
    const settled = squareShift(
      stepping(reference, [reference, moved(1, 0)]),
      square,
    );
    if (settled.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(settled.dx)).toBeLessThan(1e-6);
  });

  it('takes at most three sub-pixel steps', () => {
    // A frame that moves half a pixel further at every step never settles: the third step's place is the answer.
    const drifting = [0.5, 1, 1.5, 2, 2.5, 3].map((dx) => moved(dx, 0));
    const shift = squareShift(stepping(reference, drifting), square);
    if (shift.kind !== 'matched') throw new Error('not matched');
    expect(Math.abs(shift.dx - 1.5)).toBeLessThan(0.15);
  });

  /** A frame that shows `first` while the search reads its window, and `then` from the first sub-pixel step on. */
  const changing = (
    first: GrayImage,
    then: (x: number, y: number) => number,
  ) => {
    const window = warpedGray(first, identityHomography());
    let reads = 0;
    const span = SQUARE + 2 * SEARCH_RADIUS;
    return (x: number, y: number) => {
      reads += 1;
      return reads <= span * span ? window(x, y) : then(x, y);
    };
  };

  it('loses a square whose refinement finds the frame flat, inverted or walking out of the search', () => {
    expect(
      squareShift(
        changing(reference, () => 90),
        square,
      ),
    ).toEqual({
      kind: 'lost',
    });
    const plain = warpedGray(reference, identityHomography());
    expect(
      squareShift(
        changing(reference, (x, y) => 255 - plain(x, y)),
        square,
      ),
    ).toEqual({ kind: 'lost' });
    const far = warpedGray(moved(SEARCH_RADIUS + 3, 0), identityHomography());
    expect(
      squareShift(changing(moved(SEARCH_RADIUS - 1, 0), far), square),
    ).toEqual({ kind: 'lost' });
  });

  it('recovers any shift inside the search', () => {
    const inside = SEARCH_RADIUS - 1.5;
    fc.assert(
      fc.property(
        fc.double({ min: -inside, max: inside, noNaN: true }),
        fc.double({ min: -inside, max: inside, noNaN: true }),
        (dx, dy) => {
          const shift = shiftIn(moved(dx, dy));
          expect(shift.kind).toBe('matched');
          if (shift.kind !== 'matched') return;
          expect(Math.abs(shift.dx - dx)).toBeLessThan(0.1);
          expect(Math.abs(shift.dy - dy)).toBeLessThan(0.1);
        },
      ),
      { numRuns: 25 },
    );
  });
});
