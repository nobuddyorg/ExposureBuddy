import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { paintStroke } from '../image/brush';
import { EMPTY_SCENE, KEEP_GHOSTS } from '../stack/ghostMask';
import { includedMask, type FoundInstances } from './instances';
import {
  editedMask,
  instancesAt,
  NO_EDIT,
  PAINTED_IN,
  PAINTED_OUT,
  sameEdit,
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

describe('the painted values', () => {
  it('are the ghost brush’s, so the same brush paints people in and out, and untouched lies between', () => {
    expect(PAINTED_IN).toBe(KEEP_GHOSTS);
    expect(PAINTED_OUT).toBe(EMPTY_SCENE);
    expect(UNPAINTED).not.toBe(PAINTED_IN);
    expect(UNPAINTED).not.toBe(PAINTED_OUT);
    expect(NO_EDIT.excluded).toEqual([]);
    expect(Array.from(NO_EDIT.painted.data)).toEqual([UNPAINTED]);
  });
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

describe('instancesAt', () => {
  it('names every instance whose own pixel lies under the point, not just its bounds', () => {
    expect(instancesAt(found, { x: 0.5, y: 0.5 })).toEqual([0]);
    expect(instancesAt(found, { x: 1.9, y: 1.9 })).toEqual([0]);
    // Inside the person's bounds, beside the person.
    expect(instancesAt(found, { x: 0.5, y: 1.5 })).toEqual([]);
    expect(instancesAt(found, { x: 3.2, y: 0.7 })).toEqual([1]);
    expect(instancesAt(found, { x: 1.5, y: 0.5 })).toEqual([0]);
  });

  it('reads the instance at its own place, not from the photo’s corner', () => {
    const moved: FoundInstances = {
      width: 6,
      height: 4,
      instances: [
        { ...found.instances[0], bounds: { x: 3, y: 2, width: 2, height: 2 } },
      ],
    };
    expect(instancesAt(moved, { x: 4.5, y: 3.5 })).toEqual([0]);
    expect(instancesAt(moved, { x: 3.5, y: 3.5 })).toEqual([]);
    // Left of the bounds on its second row, and right of them on its first: beside it, whatever the rows hold.
    expect(instancesAt(moved, { x: 2.5, y: 3.5 })).toEqual([]);
    expect(instancesAt(moved, { x: 5.5, y: 2.5 })).toEqual([]);
  });

  it('is empty beside every instance and off the photo', () => {
    expect(instancesAt(found, { x: 2.5, y: 0.5 })).toEqual([]);
    expect(instancesAt(found, { x: 3.5, y: 1.5 })).toEqual([]);
    expect(instancesAt(found, { x: -0.5, y: 0.5 })).toEqual([]);
    expect(instancesAt(found, { x: 0.5, y: -0.5 })).toEqual([]);
    expect(instancesAt(found, { x: 4, y: 0.5 })).toEqual([]);
    expect(instancesAt(found, { x: 0.5, y: 2 })).toEqual([]);
  });

  it('names both where two overlap, in order', () => {
    const overlapping: FoundInstances = {
      ...found,
      instances: [found.instances[0], found.instances[0]],
    };
    expect(instancesAt(overlapping, { x: 1, y: 1 })).toEqual([0, 1]);
  });
});

describe('toggleInstance', () => {
  it('leaves an instance out, and a second toggle brings it back, the paint untouched', () => {
    const out = toggleInstance(NO_EDIT, 2);
    expect(out.excluded).toEqual([2]);
    expect(out.painted).toBe(NO_EDIT.painted);
    expect(toggleInstance(toggleInstance(out, 0), 2).excluded).toEqual([0]);
    expect(NO_EDIT.excluded).toEqual([]);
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
