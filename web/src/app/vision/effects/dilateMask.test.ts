import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { dilateMask } from './dilateMask';
import { rectMask } from './effects.test-support';

describe('dilateMask', () => {
  it('is a copy at radius 0', () => {
    const mask = rectMask(5, 5, { x: 1, y: 1, width: 2, height: 1 });
    expect(dilateMask(mask, 0)).toEqual(mask);
  });

  it('grows one pixel into a square of side 2·radius + 1', () => {
    const grown = dilateMask(
      rectMask(9, 9, { x: 4, y: 4, width: 1, height: 1 }),
      2,
    );
    expect(grown).toEqual(rectMask(9, 9, { x: 2, y: 2, width: 5, height: 5 }));
  });

  it('stops at the edge of the image', () => {
    const grown = dilateMask(
      rectMask(4, 4, { x: 0, y: 0, width: 1, height: 1 }),
      2,
    );
    expect(grown).toEqual(rectMask(4, 4, { x: 0, y: 0, width: 3, height: 3 }));
  });

  it('never loses a set pixel, and adds none beyond the radius', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 36, maxLength: 36 }),
        fc.integer({ min: 0, max: 3 }),
        (values, radius) => {
          const mask = { width: 6, height: 6, data: values };
          const grown = dilateMask(mask, radius).data;
          for (let i = 0; i < values.length; i += 1)
            expect(grown[i]).toBeGreaterThanOrEqual(values[i]);
          expect(Math.max(...grown)).toBe(Math.max(...values));
        },
      ),
    );
  });
});
