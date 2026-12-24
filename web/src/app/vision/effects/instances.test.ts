import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Rect } from '../types';
import {
  addInstance,
  includedMask,
  mergeInstances,
  preferCloseUps,
  readingOrder,
  SAME_INSTANCE_SHARE,
  SAME_OUTLINE_IOU,
  unionMask,
} from './instances';
import type { FoundInstances, InstanceMask } from './instanceMask';

/** A solid instance over `bounds`. */
const block = (bounds: Rect): InstanceMask => ({
  score: 0.9,
  bounds,
  data: new Uint8Array(bounds.width * bounds.height).fill(255),
});

describe('addInstance', () => {
  it('adds an instance that meets no kept one as a new one, last', () => {
    const left = block({ x: 0, y: 0, width: 2, height: 2 });
    const right = block({ x: 4, y: 0, width: 2, height: 2 });
    expect(addInstance([left], right)).toEqual([left, right]);
  });

  it('merges a partial view of a kept instance into it: their union, in place of the kept one', () => {
    const whole = block({ x: 0, y: 0, width: 4, height: 6 });
    const cut = block({ x: 2, y: 3, width: 4, height: 3 });
    const [merged] = addInstance([whole], cut);
    expect(merged.bounds).toEqual({ x: 0, y: 0, width: 6, height: 6 });
    // Rows 0–2: the kept instance's four columns; rows 3–5: all six.
    expect(Array.from(merged.data)).toEqual([
      ...[255, 255, 255, 255, 0, 0],
      ...[255, 255, 255, 255, 0, 0],
      ...[255, 255, 255, 255, 0, 0],
      ...[255, 255, 255, 255, 255, 255],
      ...[255, 255, 255, 255, 255, 255],
      ...[255, 255, 255, 255, 255, 255],
    ]);
  });

  it('merges an instance seen lower down into the one kept above it, their bounds united', () => {
    const upper = block({ x: 3, y: 2, width: 2, height: 4 });
    const lower = block({ x: 3, y: 4, width: 2, height: 4 });
    const [merged] = addInstance([upper], lower);
    expect(merged.bounds).toEqual({ x: 3, y: 2, width: 2, height: 6 });
    expect(Array.from(merged.data)).toEqual(new Array(12).fill(255));
  });

  it('keeps the surer score of an instance seen twice', () => {
    const unsure = {
      ...block({ x: 0, y: 0, width: 2, height: 2 }),
      score: 0.2,
    };
    const sure = { ...block({ x: 0, y: 0, width: 3, height: 2 }), score: 0.8 };
    expect(addInstance([unsure], sure)[0].score).toBe(0.8);
    expect(addInstance([sure], unsure)[0].score).toBe(0.8);
  });

  it('weighs the share against the pixels on the smaller instance, not its bounds', () => {
    // An L in a 3 × 3 box, five pixels on; the found one shares four of them, under half its box but over half its pixels.
    const bounds = { x: 0, y: 0, width: 3, height: 3 };
    const kept = {
      bounds,
      data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255, 255),
      score: 0.9,
    };
    const found = {
      bounds,
      data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255, 0),
      score: 0.9,
    };
    expect(addInstance([kept], found)).toHaveLength(1);
  });

  it(`merges at exactly ${SAME_INSTANCE_SHARE} of the smaller instance shared, not below`, () => {
    expect(SAME_INSTANCE_SHARE).toBe(0.5);
    const kept = block({ x: 0, y: 0, width: 10, height: 1 });
    // Four pixels long, two or one of them on the kept instance.
    const half = block({ x: 8, y: 0, width: 4, height: 1 });
    const less = block({ x: 9, y: 0, width: 4, height: 1 });
    expect(addInstance([kept], half)).toHaveLength(1);
    expect(addInstance([kept], less)).toHaveLength(2);
  });

  it('measures the share by pixels on both, not by the bounds they share', () => {
    // Two diagonals in the same 2 × 2 box: the boxes are one, the pixels never meet.
    const falling = {
      bounds: { x: 0, y: 0, width: 2, height: 2 },
      data: Uint8Array.of(255, 0, 0, 255),
      score: 0.9,
    };
    const rising = {
      bounds: { x: 0, y: 0, width: 2, height: 2 },
      data: Uint8Array.of(0, 255, 255, 0),
      score: 0.9,
    };
    expect(addInstance([falling], rising)).toEqual([falling, rising]);
  });

  it('counts the shared pixels where two instances of other sizes and places overlap', () => {
    // 5 × 4 at (2, 1) and 4 × 6 at (5, 3) both cover x 5 and 6, y 3 and 4.
    const wide = block({ x: 2, y: 1, width: 5, height: 4 });
    // Those four pixels and four more are on the tall one, so half of it is shared.
    const tall = block({ x: 5, y: 3, width: 4, height: 6 });
    tall.data.fill(0);
    for (const at of [0, 1, 4, 5, 20, 21, 22, 23]) tall.data[at] = 255;
    expect(addInstance([wide], tall)).toHaveLength(1);
    expect(addInstance([tall], wide)).toHaveLength(1);
    // Without the wide one's pixel at (6, 4), three of eight are.
    const wideWithHole = { ...wide, data: wide.data.slice() };
    wideWithHole.data[3 * 5 + 4] = 0;
    expect(addInstance([wideWithHole], tall)).toHaveLength(2);
    expect(addInstance([tall], wideWithHole)).toHaveLength(2);
  });

  it('keeps instances apart whose bounds only touch, beside or below each other', () => {
    const first = block({ x: 0, y: 0, width: 3, height: 3 });
    for (const [x, y] of [
      [3, 0],
      [0, 3],
      [3, 3],
    ]) {
      const next = block({ x, y, width: 3, height: 3 });
      expect(addInstance([first], next)).toEqual([first, next]);
      expect(addInstance([next], first)).toEqual([next, first]);
    }
  });

  it('never takes an empty instance for any other', () => {
    const kept = block({ x: 0, y: 0, width: 2, height: 2 });
    const empty = {
      bounds: { x: 0, y: 0, width: 2, height: 2 },
      data: new Uint8Array(4),
      score: 0.9,
    };
    expect(addInstance([kept], empty)).toHaveLength(2);
  });

  it('joins two kept instances that one found instance bridges', () => {
    const left = block({ x: 0, y: 0, width: 2, height: 2 });
    const middle = block({ x: 10, y: 0, width: 2, height: 2 });
    const right = block({ x: 4, y: 0, width: 2, height: 2 });
    const bridge = block({ x: 0, y: 0, width: 6, height: 2 });
    const kept = addInstance(addInstance([left], middle), right);
    const merged = addInstance(kept, bridge);
    expect(merged.map((instance) => instance.bounds)).toEqual([
      { x: 10, y: 0, width: 2, height: 2 },
      { x: 0, y: 0, width: 6, height: 2 },
    ]);
  });
});

describe('mergeInstances', () => {
  it('is each instance once: those seen more than once merged, the others as they are', () => {
    const left = block({ x: 0, y: 0, width: 4, height: 2 });
    const right = block({ x: 9, y: 0, width: 2, height: 2 });
    const again = block({ x: 1, y: 0, width: 4, height: 2 });
    expect(
      mergeInstances([left, right, again]).map((instance) => instance.bounds),
    ).toEqual([
      { x: 9, y: 0, width: 2, height: 2 },
      { x: 0, y: 0, width: 5, height: 2 },
    ]);
    expect(mergeInstances([])).toEqual([]);
  });
});

describe('preferCloseUps', () => {
  const row = (x: number, width: number) =>
    block({ x, y: 0, width, height: 1 });

  it(`drops the whole photo's outline of a person from an intersection over union of ${SAME_OUTLINE_IOU} with a close-up on`, () => {
    // 10 pixels against 5 of them: exactly half of the union. Against 5 and one beside: 5 of 11.
    const coarse = row(0, 10);
    expect(preferCloseUps([coarse], [row(0, 5)])).toEqual([row(0, 5)]);
    expect(preferCloseUps([coarse], [row(5, 6)])).toEqual([row(0, 11)]);
  });

  it('keeps a person only the whole photo showed, before the close-ups', () => {
    const alone = row(20, 4);
    const [near, finer] = [row(0, 10), row(1, 8)];
    expect(preferCloseUps([near, alone], [finer])).toEqual([alone, finer]);
  });

  it('keeps an outline over two people, which joins them as before', () => {
    const both = row(0, 10);
    expect(preferCloseUps([both], [row(0, 4), row(6, 4)])).toEqual([both]);
  });

  it('merges the whole photo alone as before', () => {
    const passes = [row(0, 4), row(1, 4), row(9, 2)];
    expect(preferCloseUps(passes, [])).toEqual(mergeInstances(passes));
  });

  it('keeps an empty instance: it shares no outline with anyone', () => {
    const empty = { ...row(0, 3), data: new Uint8Array(3) };
    expect(preferCloseUps([empty], [empty])).toEqual([empty, empty]);
  });

  it('marks every pixel of the close-ups, and none that neither pass marked', () => {
    const instance = fc
      .record({ x: fc.nat(8), y: fc.nat(8) })
      .chain(({ x, y }) =>
        fc.array(fc.boolean(), { minLength: 16, maxLength: 16 }).map((on) => ({
          bounds: { x, y, width: 4, height: 4 },
          data: Uint8Array.from(on, (inside) => (inside ? 255 : 0)),
          score: 0.9,
        })),
      );
    const passes = fc.array(instance, { maxLength: 4 });
    const unionOf = (instances: readonly InstanceMask[]) =>
      unionMask({ width: 12, height: 12, instances }).data;
    fc.assert(
      fc.property(passes, passes, (whole, closeUps) => {
        const marked = unionOf(preferCloseUps(whole, closeUps));
        const seen = unionOf([...whole, ...closeUps]);
        unionOf(closeUps).forEach((value, at) => {
          expect(marked[at]).toBeGreaterThanOrEqual(value);
          expect(marked[at]).toBeLessThanOrEqual(seen[at]);
        });
      }),
    );
  });
});

describe('readingOrder', () => {
  it('goes in lines from the top, each from the left', () => {
    const tallRight = block({ x: 20, y: 0, width: 4, height: 20 });
    // Its top lies above the tall one's middle: the same line, and further left.
    const shortLeft = block({ x: 2, y: 8, width: 4, height: 12 });
    // Below that middle: the next line.
    const below = block({ x: 0, y: 11, width: 4, height: 6 });
    const lower = block({ x: 30, y: 40, width: 2, height: 2 });
    const lowerLeft = block({ x: 10, y: 41, width: 2, height: 2 });
    expect(
      readingOrder([lower, below, tallRight, lowerLeft, shortLeft]),
    ).toEqual([shortLeft, tallRight, below, lowerLeft, lower]);
  });

  it('takes a top exactly at the middle into the line', () => {
    const first = block({ x: 5, y: 0, width: 2, height: 10 });
    const atMiddle = block({ x: 0, y: 5, width: 2, height: 2 });
    expect(readingOrder([first, atMiddle])).toEqual([atMiddle, first]);
  });

  it('is empty for nobody, and leaves the list it was given as it was', () => {
    expect(readingOrder([])).toEqual([]);
    const given = [
      block({ x: 5, y: 5, width: 1, height: 1 }),
      block({ x: 0, y: 0, width: 1, height: 1 }),
    ];
    const before = [...given];
    readingOrder(given);
    expect(given).toEqual(before);
  });
});

describe('unionMask and includedMask', () => {
  const found: FoundInstances = {
    width: 4,
    height: 2,
    instances: [
      {
        score: 0.9,
        bounds: { x: 0, y: 0, width: 2, height: 1 },
        data: Uint8Array.of(255, 100),
      },
      {
        score: 0.9,
        bounds: { x: 1, y: 0, width: 2, height: 2 },
        data: Uint8Array.of(200, 255, 0, 255),
      },
    ],
  };

  it('adds the instances up at their places, the larger value where two overlap', () => {
    const mask = unionMask(found);
    expect([mask.width, mask.height]).toEqual([4, 2]);
    expect(Array.from(mask.data)).toEqual([255, 200, 255, 0, 0, 0, 255, 0]);
    expect(includedMask(found, [])).toEqual(mask);
  });

  it('leaves out the instances at the indices asked for', () => {
    expect(Array.from(includedMask(found, [1]).data)).toEqual([
      255, 100, 0, 0, 0, 0, 0, 0,
    ]);
    expect(Array.from(includedMask(found, [0, 1]).data)).toEqual(
      new Array(8).fill(0),
    );
  });
});
