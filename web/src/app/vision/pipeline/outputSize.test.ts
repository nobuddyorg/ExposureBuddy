import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { fitWithin } from '../image/fitWithin';
import {
  DEFAULT_BUDGET_BYTES,
  MAX_WORKING_PIXELS,
  MIN_LONG_EDGE,
  estimateOutput,
  qualityLongEdge,
  type OutputQuality,
} from './budget';
import {
  QUALITIES_LARGEST_FIRST,
  SINGLE_BYTES_PER_PIXEL,
  TYPICAL_PHOTO,
  defaultBurstQuality,
  defaultSingleQuality,
  detectionLongEdge,
  singleOutput,
} from './outputSize';
import { previewPeakBytes } from './preview';

const MEBIBYTE = 1024 * 1024;
const PHONE = { width: 4032, height: 3024 };

describe('QUALITIES_LARGEST_FIRST and TYPICAL_PHOTO', () => {
  it('lists the sizes from the original down, and stands in for a 12 MP phone photo', () => {
    expect(QUALITIES_LARGEST_FIRST).toEqual([
      'original',
      'high',
      'standard',
      'low',
    ]);
    expect(TYPICAL_PHOTO).toEqual(PHONE);
  });
});

describe('defaultBurstQuality', () => {
  const burst = (frameCount: number, budgetBytes: number, workers = 1) =>
    defaultBurstQuality({
      source: PHONE,
      frameCount,
      budgetBytes,
      requestedWorkers: workers,
    });

  it('is the original on a desktop that reports plenty of memory', () => {
    expect(burst(10, 2048 * MEBIBYTE, 3)).toBe('original');
  });

  it('steps down as the burst grows on a phone', () => {
    expect(burst(10, 768 * MEBIBYTE, 3)).toBe('original');
    expect(burst(20, 768 * MEBIBYTE, 3)).toBe('high');
    expect(burst(20, 256 * MEBIBYTE)).toBe('standard');
  });

  it('takes no size that memory makes smaller, even in one pass', () => {
    // Two frames: rendering is the peak, so the original fits only smaller, though in one pass.
    const original = estimateOutput({
      source: PHONE,
      frameCount: 2,
      budgetBytes: 256 * MEBIBYTE,
      quality: 'original',
      requestedWorkers: 1,
    });
    expect(original).toMatchObject({ passes: 1, limited: true });
    expect(burst(2, 256 * MEBIBYTE)).toBe('high');
  });

  it('takes no size that needs more passes over the photos', () => {
    const high = estimateOutput({
      source: PHONE,
      frameCount: 40,
      budgetBytes: 512 * MEBIBYTE,
      quality: 'high',
      requestedWorkers: 1,
    });
    expect(high).toMatchObject({ passes: 2, limited: false });
    expect(burst(40, 512 * MEBIBYTE)).toBe('standard');
  });

  it('falls back to the smallest when none fits whole', () => {
    expect(burst(10, 1)).toBe('low');
  });

  it('is the largest size that comes out whole in one pass', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 60 }),
        fc.integer({ min: 64, max: 2048 }),
        fc.integer({ min: 1, max: 4 }),
        (frameCount, mebibytes, requestedWorkers) => {
          const input = {
            source: PHONE,
            frameCount,
            budgetBytes: mebibytes * MEBIBYTE,
            requestedWorkers,
          };
          const whole = (quality: OutputQuality) => {
            const estimate = estimateOutput({ ...input, quality });
            return estimate.passes === 1 && !estimate.limited;
          };
          const chosen = defaultBurstQuality(input);
          const larger = QUALITIES_LARGEST_FIRST.slice(
            0,
            QUALITIES_LARGEST_FIRST.indexOf(chosen),
          );
          expect(larger.some(whole)).toBe(false);
          expect(whole(chosen) || chosen === 'low').toBe(true);
        },
      ),
    );
  });
});

describe('singleOutput', () => {
  const single = (
    source: { width: number; height: number },
    budgetBytes: number,
    quality: OutputQuality,
  ) => singleOutput({ source, budgetBytes, quality });

  it('comes out at the original size where the budget holds it', () => {
    expect(single(PHONE, 2048 * MEBIBYTE, 'original')).toEqual({
      width: 4032,
      height: 3024,
      longEdge: 4032,
      limited: false,
    });
  });

  it('comes out at the chosen size, never upscaled', () => {
    expect(single(PHONE, DEFAULT_BUDGET_BYTES, 'standard')).toEqual({
      width: 1600,
      height: 1200,
      longEdge: 1600,
      limited: false,
    });
    expect(single({ width: 480, height: 640 }, 1, 'original')).toEqual({
      width: 480,
      height: 640,
      longEdge: 640,
      limited: false,
    });
  });

  it('comes out as large as the budget holds, and says that memory made it smaller', () => {
    // 768 MiB less the preview's 83,635,200 bytes holds 9,020,889 pixels at 80 bytes: 3468 × 2601 does, 3469 × 2602 does not.
    expect(single(PHONE, 768 * MEBIBYTE, 'original')).toEqual({
      width: 3468,
      height: 2601,
      longEdge: 3468,
      limited: true,
    });
  });

  it('stays under the largest canvas without calling that a lack of memory', () => {
    // 4158 × 4035 is 314 pixels over the cap after rounding, so one pixel comes off the long edge.
    expect(
      single({ width: 4210, height: 4085 }, 2048 * MEBIBYTE, 'original'),
    ).toEqual({
      width: 4157,
      height: 4034,
      longEdge: 4157,
      limited: false,
    });
  });

  it('takes a size whose peak, with the preview beside it, is exactly the budget', () => {
    const source = { width: 1000, height: 500 };
    const exact =
      1000 * 500 * SINGLE_BYTES_PER_PIXEL + previewPeakBytes(source);
    expect(single(source, exact, 'original')).toEqual({
      width: 1000,
      height: 500,
      longEdge: 1000,
      limited: false,
    });
    expect(single(source, exact - 1, 'original')).toMatchObject({
      longEdge: 999,
      limited: false,
    });
  });

  it('never goes below the floor for lack of memory', () => {
    expect(single(PHONE, 1, 'original')).toEqual({
      width: 640,
      height: 480,
      longEdge: 640,
      limited: true,
    });
  });

  it('is the largest long edge that fits, within the size chosen and the canvas cap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 9000 }),
        fc.integer({ min: 200, max: 9000 }),
        fc.integer({ min: 1, max: 2048 }),
        fc.constantFrom(...QUALITIES_LARGEST_FIRST),
        (width, height, mebibytes, quality) => {
          const source = { width, height };
          const budgetBytes = mebibytes * MEBIBYTE;
          const output = single(source, budgetBytes, quality);
          const fits = (size: { width: number; height: number }) =>
            size.width * size.height <=
            Math.min(
              MAX_WORKING_PIXELS,
              (budgetBytes - previewPeakBytes(source)) / SINGLE_BYTES_PER_PIXEL,
            );
          const wanted = Math.floor(
            Math.min(
              qualityLongEdge(quality),
              Math.max(width, height) *
                Math.min(1, Math.sqrt(MAX_WORKING_PIXELS / (width * height))),
            ),
          );
          const { width: fittedWidth, height: fittedHeight } = fitWithin(
            source,
            output.longEdge,
          );
          expect(output).toMatchObject({
            width: fittedWidth,
            height: fittedHeight,
          });
          expect(output.longEdge).toBe(Math.max(output.width, output.height));
          expect(output.longEdge).toBeLessThanOrEqual(wanted);
          if (output.longEdge > MIN_LONG_EDGE) expect(fits(output)).toBe(true);
          if (output.longEdge < wanted)
            expect(fits(fitWithin(source, output.longEdge + 1))).toBe(false);
        },
      ),
    );
  });
});

describe('defaultSingleQuality', () => {
  const at = (budgetBytes: number) =>
    defaultSingleQuality({ source: PHONE, budgetBytes });

  it('is the largest size the budget holds as large as chosen', () => {
    expect(at(2048 * MEBIBYTE)).toBe('original');
    expect(at(768 * MEBIBYTE)).toBe('high');
    expect(at(256 * MEBIBYTE)).toBe('standard');
    expect(at(1)).toBe('low');
  });

  it('is the original for a photo smaller than every size', () => {
    expect(
      defaultSingleQuality({
        source: { width: 640, height: 480 },
        budgetBytes: 1,
      }),
    ).toBe('original');
  });
});

describe('detectionLongEdge', () => {
  it('looks at the standard size with the default budget or more, at the small one below it', () => {
    expect(detectionLongEdge(DEFAULT_BUDGET_BYTES, 4032)).toBe(1600);
    expect(detectionLongEdge(DEFAULT_BUDGET_BYTES * 4, 4032)).toBe(1600);
    expect(detectionLongEdge(DEFAULT_BUDGET_BYTES - 1, 4032)).toBe(1024);
  });

  it('never looks at more than the output', () => {
    expect(detectionLongEdge(DEFAULT_BUDGET_BYTES, 1000)).toBe(1000);
    expect(detectionLongEdge(DEFAULT_BUDGET_BYTES - 1, 800)).toBe(800);
  });
});
