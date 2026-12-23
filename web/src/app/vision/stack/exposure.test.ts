import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { noiseRgba } from '../golden.test-support';
import { bandedFromRgba, createBandedRgb, rowOf } from '../image/banded';
import type { AlignedFrame, BandedRgb, Rect, Size } from '../types';
import { applyToneCurve, estimateToneCurve, type ToneCurve } from './exposure';
import {
  flatBanded,
  fullSpans,
  paintRect,
  pixelOf,
  rectSpans,
  type Rgb,
} from './synthetic.test-support';

const SIZE: Size = { width: 16, height: 12 };
const BLOCK = 4;

/** A flat frame of `color`, covered everywhere or only inside `covered`. */
function frameOf(size: Size, color: Rgb, covered?: Rect): AlignedFrame {
  return {
    image: flatBanded(size, color),
    spans: covered ? rectSpans(size, covered) : fullSpans(size),
  };
}

/** An image of flat 4 × 4 blocks, one per level of `levels`, `columns` to a row, the same level in every channel. */
function blocksOf(levels: readonly number[], columns: number): BandedRgb {
  const image = createBandedRgb({
    width: columns * BLOCK,
    height: Math.ceil(levels.length / columns) * BLOCK,
  });
  levels.forEach((level, index) =>
    paintRect(
      image,
      {
        x: (index % columns) * BLOCK,
        y: Math.floor(index / columns) * BLOCK,
        width: BLOCK,
        height: BLOCK,
      },
      [level, level, level],
    ),
  );
  return image;
}

const covering = (image: BandedRgb): AlignedFrame => ({
  image,
  spans: fullSpans(image),
});

/** What the curve of a frame of `frameLevels` against `referenceLevels`, block by block, makes of `level`. */
function mapped(
  frameLevels: readonly number[],
  referenceLevels: readonly number[],
): (level: number) => number {
  const [red] = estimateToneCurve(
    covering(blocksOf(frameLevels, 8)),
    blocksOf(referenceLevels, 8),
  );
  return (level) => red[level];
}

const range = (count: number, first: number, step = 1) =>
  Array.from({ length: count }, (_, index) => first + index * step);

const factors = (red: number, green = red, blue = red): ToneCurve => {
  const table = (factor: number) =>
    Uint8ClampedArray.from({ length: 256 }, (_, level) => level * factor);
  return [table(red), table(green), table(blue)];
};
const IDENTITY = factors(1);

describe('estimateToneCurve', () => {
  it('brings a darker frame back to the reference, each channel by its own factor', () => {
    const [red, green, blue] = estimateToneCurve(
      frameOf(SIZE, [160, 80, 40]),
      flatBanded(SIZE, [200, 90, 60]),
    );
    expect([red[160], green[80], blue[40]]).toEqual([200, 90, 60]);
    // One level tells nothing about the others, so its factor holds for all of them.
    expect([red[80], green[160], blue[20]]).toEqual([100, 180, 30]);
  });

  it('leaves a frame that is the reference exactly as it is', () => {
    const image = bandedFromRgba(noiseRgba(64, 48, 3));
    expect(estimateToneCurve(covering(image), image)).toEqual(IDENTITY);
  });

  it('follows a tone curve no single factor describes', () => {
    const tone = (level: number) => Math.round(255 * (level / 255) ** 1.3);
    const levels = range(120, 10, 2);
    const curve = mapped(levels.map(tone), levels);
    for (const level of [40, 90, 140, 190, 230])
      expect(Math.abs(curve(tone(level)) - level)).toBeLessThanOrEqual(2);
  });

  it('interpolates the factor between two levels and holds it beyond them', () => {
    // Half the blocks go from 50 to 60 (× 1.2), half from 100 to 100 (× 1).
    const curve = mapped(
      [...range(8, 50, 0), ...range(8, 100, 0)],
      [...range(8, 60, 0), ...range(8, 100, 0)],
    );
    expect([curve(50), curve(100)]).toEqual([60, 100]);
    expect([curve(60), curve(75), curve(90)]).toEqual([70, 83, 94]);
    expect([curve(10), curve(40)]).toEqual([12, 48]);
    expect([curve(150), curve(200)]).toEqual([150, 200]);
  });

  it('averages what one level of the frame was in the reference', () => {
    const curve = mapped(range(16, 100, 0), [
      ...range(12, 100, 0),
      ...range(4, 120, 0),
    ]);
    expect(curve(100)).toBe(105);
  });

  it('is not moved by something that covers less than half of the scene in one photo only', () => {
    const scene = range(80, 60, 2);
    for (const occluder of [30, 250]) {
      const seen = scene.map((level, index) =>
        index % 8 < 3 ? occluder : level,
      );
      const curve = mapped(seen, scene);
      for (const level of [70, 120, 200])
        expect(Math.abs(curve(level) - level)).toBeLessThanOrEqual(3);
    }
  });

  it('counts a block as the scene up to 40 levels from it, and not one level further', () => {
    const scene = range(60, 100, 0);
    const withOne = (level: number) =>
      mapped([...scene, ...range(4, level, 0)], range(64, 100, 0));
    // Four of 64 blocks are the first quantile: they bend the curve while they count.
    expect(withOne(60)(60)).toBe(100);
    expect(withOne(59)(59)).toBe(59);
    expect(withOne(140)(140)).toBe(100);
    expect(withOne(141)(141)).toBe(141);
  });

  it('counts a block the exposure drives past white as white', () => {
    const scene = { frame: range(60, 100, 0), reference: range(60, 200, 0) };
    const bright = (wanted: number) =>
      mapped(
        [...scene.frame, ...range(4, 240, 0)],
        [...scene.reference, ...range(4, wanted, 0)],
      )(240);
    expect(bright(215)).toBe(215);
    expect(bright(214)).toBe(255);
  });

  it('reads the exposure between the crushed and the clipped levels only', () => {
    // Two thirds of the blocks are clipped or crushed in one of the images; the rest is a third darker.
    const usable = { frame: range(8, 100, 0), reference: range(8, 150, 0) };
    for (const [frame, reference] of [
      [8, 240],
      [120, 8],
      [250, 250],
      [200, 250],
      [250, 200],
    ])
      expect(
        mapped(
          [...range(16, frame, 0), ...usable.frame],
          [...range(16, reference, 0), ...usable.reference],
        )(100),
      ).toBe(150);
  });

  it('reads the exposure from the darkest and the brightest usable level', () => {
    expect(mapped(range(8, 9, 0), range(8, 18, 0))(9)).toBe(18);
    expect(mapped(range(8, 249, 0), range(8, 200, 0))(249)).toBe(200);
    expect(mapped(range(8, 200, 0), range(8, 249, 0))(200)).toBe(249);
    expect(mapped(range(8, 18, 0), range(8, 9, 0))(18)).toBe(9);
  });

  it('takes the median of the ratios, the upper one of an even count', () => {
    const curve = mapped(range(8, 100, 0), [
      ...range(4, 100, 0),
      ...range(4, 200, 0),
    ]);
    // Only the pairs near the ratio of 2 are left, so the frame's level becomes theirs.
    expect(curve(100)).toBe(200);
  });

  it('compares means of 4 × 4 blocks, so the noise of single pixels does not stretch the contrast', () => {
    const size = { width: 64, height: 64 };
    const image = createBandedRgb(size);
    // Alternating ± 40 around 120: every block's mean is the reference's level.
    for (const y of range(size.height, 0))
      rowOf(image, y).forEach((_, offset, row) => {
        const x = Math.floor(offset / 3);
        row[offset] = 120 + ((x + y) % 2 === 0 ? 40 : -40);
      });
    const reference = flatBanded(size, [120, 120, 120]);
    expect(estimateToneCurve(covering(image), reference)).toEqual(IDENTITY);
  });

  it('only looks at whole blocks inside the overlap', () => {
    const reference = flatBanded(SIZE, [100, 100, 100]);
    const covered = { x: 1, y: 2, width: 13, height: 10 };
    const frame = frameOf(SIZE, [80, 80, 80], covered);
    // Everything but the four whole blocks (columns 4–11, rows 4–11) is off, inside the overlap and outside.
    paintRect(frame.image, { x: 0, y: 0, width: 4, height: 12 }, [200, 9, 9]);
    paintRect(frame.image, { x: 12, y: 0, width: 4, height: 12 }, [9, 200, 9]);
    paintRect(frame.image, { x: 0, y: 0, width: 16, height: 4 }, [9, 9, 200]);
    const [red, green, blue] = estimateToneCurve(frame, reference);
    expect([red[80], green[80], blue[80]]).toEqual([100, 100, 100]);
    expect([red[200], green[200], blue[200]]).toEqual([250, 250, 250]);
  });

  it('takes a block only where all four of its rows are covered', () => {
    const reference = flatBanded(SIZE, [100, 100, 100]);
    const frame = frameOf(SIZE, [100, 100, 100]);
    paintRect(frame.image, { x: 0, y: 0, width: 4, height: 12 }, [80, 80, 80]);
    paintRect(frame.image, { x: 12, y: 0, width: 4, height: 12 }, [80, 80, 80]);
    for (const y of [1, 6, 11]) {
      frame.spans.start[y] = 1;
      frame.spans.end[y] = 15;
    }
    expect(estimateToneCurve(frame, reference)).toEqual(IDENTITY);
  });

  it('keeps the factor between a half and two', () => {
    const [red, green, blue] = estimateToneCurve(
      frameOf(SIZE, [20, 240, 100]),
      flatBanded(SIZE, [240, 20, 100]),
    );
    expect([red[20], green[240], blue[100]]).toEqual([40, 120, 100]);
  });

  it('leaves the frame alone without a whole block of overlap', () => {
    const frame = frameOf(SIZE, [100, 100, 100], {
      x: 5,
      y: 0,
      width: 6,
      height: 12,
    });
    const reference = flatBanded(SIZE, [200, 200, 200]);
    expect(estimateToneCurve(frame, reference)).toEqual(IDENTITY);
  });

  it('leaves a channel alone that is black, or clipped, in one of the images', () => {
    const reference = flatBanded(SIZE, [120, 255, 0]);
    expect(estimateToneCurve(frameOf(SIZE, [0, 120, 120]), reference)).toEqual(
      IDENTITY,
    );
  });

  it('keeps black black where the frame is black in part', () => {
    const curve = mapped(
      [...range(8, 0, 0), ...range(8, 100, 0)],
      [...range(8, 5, 0), ...range(8, 120, 0)],
    );
    expect(curve(0)).toBe(0);
    expect(curve(50)).toBe(55);
    expect(curve(100)).toBe(120);
  });

  it('gives a flat frame the reference’s colour whatever both are, within a factor of two', () => {
    const color = fc.tuple(
      fc.integer({ min: 9, max: 249 }),
      fc.integer({ min: 9, max: 249 }),
      fc.integer({ min: 9, max: 249 }),
    );
    fc.assert(
      fc.property(color, color, (frameColor, referenceColor) => {
        const curve = estimateToneCurve(
          frameOf(SIZE, frameColor),
          flatBanded(SIZE, referenceColor),
        );
        for (const channel of [0, 1, 2]) {
          const level = frameColor[channel];
          const wanted = Math.min(
            2 * level,
            Math.max(0.5 * level, referenceColor[channel]),
          );
          expect(Math.abs(curve[channel][level] - wanted)).toBeLessThanOrEqual(
            0.5,
          );
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe('applyToneCurve', () => {
  it('sends covered pixels through the curve, each channel through its own table, the last pixel included', () => {
    const size: Size = { width: 3, height: 2 };
    const frame = frameOf(size, [10, 20, 30]);
    applyToneCurve(frame, factors(2, 1, 1.5));
    expect(pixelOf(frame.image, 2, 1)).toEqual([20, 20, 45]);
    expect(pixelOf(frame.image, 0, 0)).toEqual([20, 20, 45]);
  });

  it('skips uncovered pixels', () => {
    const frame = frameOf(SIZE, [100, 100, 100], {
      x: 2,
      y: 0,
      width: 6,
      height: 12,
    });
    applyToneCurve(frame, factors(2));
    expect(pixelOf(frame.image, 1, 0)).toEqual([100, 100, 100]);
    expect(pixelOf(frame.image, 2, 0)).toEqual([200, 200, 200]);
    expect(pixelOf(frame.image, 7, 11)).toEqual([200, 200, 200]);
    expect(pixelOf(frame.image, 8, 11)).toEqual([100, 100, 100]);
  });

  it('touches only the rows asked for', () => {
    const frame = frameOf(SIZE, [100, 100, 100]);
    applyToneCurve(frame, factors(2), { start: 3, end: 5 });
    expect(pixelOf(frame.image, 0, 2)).toEqual([100, 100, 100]);
    expect(pixelOf(frame.image, 0, 3)).toEqual([200, 200, 200]);
    expect(pixelOf(frame.image, 15, 4)).toEqual([200, 200, 200]);
    expect(pixelOf(frame.image, 0, 5)).toEqual([100, 100, 100]);
  });
});
