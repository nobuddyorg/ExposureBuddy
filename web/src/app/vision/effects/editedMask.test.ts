import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { paintStroke } from '../image/brush';
import { editedMask, sameEdit } from './editedMask';
import { includedMask } from './instances';
import type { FoundInstances } from './instanceMask';
import {
  NO_EDIT,
  PAINTED_IN,
  PAINTED_OUT,
  toggleInstance,
  UNPAINTED,
  type PeopleEdit,
} from './peopleEdit';

// A 4 × 2 photo: a person on the left two columns, a statue on the right column of the top row.
const found: FoundInstances = {
  width: 4,
  height: 2,
  instances: [
    {
      score: 0.9,
      bounds: { x: 0, y: 0, width: 2, height: 2 },
      data: Uint8Array.of(255, 255, 0, 255),
    },
    {
      score: 0.9,
      bounds: { x: 3, y: 0, width: 1, height: 1 },
      data: Uint8Array.of(255),
    },
  ],
};

const grid = (width: number, height: number, cells: readonly number[]) => ({
  width,
  height,
  data: Uint8Array.from(cells),
});

describe('editedMask', () => {
  it('is everything found when nothing is edited', () => {
    expect(editedMask(found, NO_EDIT)).toEqual(includedMask(found, []));
  });

  it('leaves out the instances excluded, and keeps the rest to the pixel', () => {
    expect(
      Array.from(editedMask(found, toggleInstance(NO_EDIT, 1)).data),
    ).toEqual([...[255, 255, 0, 0], ...[0, 255, 0, 0]]);
  });

  it('puts the painted cells over what was found, a cell stretched over its share of the photo', () => {
    // A 2 × 1 grid: the left half painted out, the right half painted in.
    const edit: PeopleEdit = {
      excluded: [],
      painted: grid(2, 1, [PAINTED_OUT, PAINTED_IN]),
    };
    expect(Array.from(editedMask(found, edit).data)).toEqual([
      ...[0, 0, 255, 255],
      ...[0, 0, 255, 255],
    ]);
  });

  it('paints over an excluded instance too, and leaves unpainted cells to the model', () => {
    const edit: PeopleEdit = {
      excluded: [0],
      painted: grid(4, 1, [UNPAINTED, PAINTED_IN, UNPAINTED, UNPAINTED]),
    };
    expect(Array.from(editedMask(found, edit).data)).toEqual([
      ...[0, 255, 0, 255],
      ...[0, 255, 0, 0],
    ]);
  });

  it('paints exactly where a stroke of the brush went', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 3 }),
        fc.constantFrom(PAINTED_IN, PAINTED_OUT),
        (x, y, value) => {
          const painted = grid(8, 4, new Array(32).fill(UNPAINTED));
          paintStroke(painted, {
            from: { x: x + 0.5, y: y + 0.5 },
            to: { x: x + 0.5, y: y + 0.5 },
            radius: 0,
            value,
          });
          const big: FoundInstances = { width: 8, height: 4, instances: [] };
          const mask = editedMask(big, { excluded: [], painted });
          mask.data.forEach((pixel, at) => {
            const here = at === y * 8 + x;
            expect(pixel).toBe(here ? value : 0);
          });
        },
      ),
    );
  });
});

describe('sameEdit', () => {
  it('is the same for the same instances left out in any order and the same cells painted', () => {
    const painted = grid(2, 1, [PAINTED_IN, UNPAINTED]);
    expect(
      sameEdit(
        { excluded: [3, 1], painted },
        { excluded: [1, 3], painted: grid(2, 1, [PAINTED_IN, UNPAINTED]) },
      ),
    ).toBe(true);
    expect(sameEdit(NO_EDIT, NO_EDIT)).toBe(true);
  });

  it('differs by an instance, a cell, or the grid’s shape', () => {
    const painted = grid(2, 1, [PAINTED_IN, UNPAINTED]);
    const edit = { excluded: [1], painted };
    expect(sameEdit(edit, { ...edit, excluded: [] })).toBe(false);
    expect(sameEdit(edit, { ...edit, excluded: [2] })).toBe(false);
    expect(sameEdit(edit, { ...edit, excluded: [1, 12] })).toBe(false);
    expect(
      sameEdit(edit, {
        ...edit,
        painted: grid(2, 1, [PAINTED_IN, PAINTED_OUT]),
      }),
    ).toBe(false);
    expect(
      sameEdit(edit, { ...edit, painted: grid(1, 2, [PAINTED_IN, UNPAINTED]) }),
    ).toBe(false);
    expect(
      sameEdit(edit, {
        ...edit,
        painted: grid(2, 2, [PAINTED_IN, UNPAINTED, UNPAINTED, UNPAINTED]),
      }),
    ).toBe(false);
  });
});
