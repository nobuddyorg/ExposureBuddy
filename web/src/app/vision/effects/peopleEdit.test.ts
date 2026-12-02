import { describe, expect, it } from 'vitest';

import { EMPTY_SCENE, KEEP_GHOSTS } from '../stack/ghostMask';
import type { FoundInstances } from './instanceMask';
import {
  instancesAt,
  NO_EDIT,
  PAINTED_IN,
  PAINTED_OUT,
  toggleInstance,
  UNPAINTED,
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
