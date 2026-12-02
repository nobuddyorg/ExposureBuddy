import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { fitWithin } from './fitWithin';

describe('fitWithin', () => {
  it('shrinks the long edge to the limit and keeps the aspect', () => {
    expect(fitWithin({ width: 4000, height: 3000 }, 1000)).toEqual({
      width: 1000,
      height: 750,
      scale: 0.25,
    });
    expect(fitWithin({ width: 300, height: 900 }, 300)).toEqual({
      width: 100,
      height: 300,
      scale: 1 / 3,
    });
  });

  it('never upscales, and keeps a size whose long edge is exactly the limit', () => {
    expect(fitWithin({ width: 320, height: 200 }, 1000)).toEqual({
      width: 320,
      height: 200,
      scale: 1,
    });
    expect(fitWithin({ width: 1000, height: 750 }, 1000)).toEqual({
      width: 1000,
      height: 750,
      scale: 1,
    });
  });

  it('rounds and keeps every edge at least 1 px', () => {
    expect(fitWithin({ width: 1000, height: 1 }, 10)).toEqual({
      width: 10,
      height: 1,
      scale: 0.01,
    });
  });

  it('keeps scale ≤ 1, the long edge within the limit and the aspect, for any size', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 5000 }),
        (width, height, maxLongEdge) => {
          const fitted = fitWithin({ width, height }, maxLongEdge);
          expect(fitted.scale).toBeLessThanOrEqual(1);
          expect(fitted.scale).toBeGreaterThan(0);
          expect(Math.max(fitted.width, fitted.height)).toBeLessThanOrEqual(
            Math.max(maxLongEdge, 1),
          );
          // Below 2 px an edge is held at 1 by the clamp, which rightly breaks the aspect.
          if (Math.min(fitted.width, fitted.height) < 2) return;
          const originalAspect = width / height;
          const fittedAspect = fitted.width / fitted.height;
          const roundingTolerance = 1.5 / Math.min(fitted.width, fitted.height);
          expect(
            Math.abs(fittedAspect / originalAspect - 1),
          ).toBeLessThanOrEqual(roundingTolerance);
        },
      ),
    );
  });
});
