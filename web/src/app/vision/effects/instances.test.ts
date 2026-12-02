import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { GrayImage, Rect } from '../types';
import {
  foundQueries,
  paintInstances,
  type SegmentationOutputs,
} from './instances';

interface Query {
  /** Logit per class slot; every other slot is far below any threshold. */
  readonly logits: Readonly<Record<number, number>>;
  /** `maskSide²` mask logits, row by row. */
  readonly mask: readonly number[];
}

function outputsOf(
  queries: readonly Query[],
  shape: { readonly slots: number; readonly maskSide: number },
): SegmentationOutputs {
  const labels = new Float32Array(queries.length * shape.slots).fill(-20);
  queries.forEach((query, index) => {
    for (const [slot, logit] of Object.entries(query.logits))
      labels[index * shape.slots + Number(slot)] = logit;
  });
  return {
    labels,
    masks: Float32Array.from(queries.flatMap((query) => query.mask)),
    maskSide: shape.maskSide,
  };
}

const blank = (width: number, height: number): GrayImage => ({
  width,
  height,
  data: new Uint8Array(width * height),
});
const PERSON = { classes: [1], minimumProbability: 0.3 };
const SHAPE = { slots: 4, maskSide: 2 };
const NOWHERE = [-1, -1, -1, -1];
const logitOf = (probability: number) =>
  Math.log(probability / (1 - probability));

describe('foundQueries', () => {
  it('keeps the queries whose probability of a wanted class passes the threshold, in order', () => {
    const outputs = outputsOf(
      [
        { logits: { 1: logitOf(0.9) }, mask: NOWHERE },
        { logits: { 1: logitOf(0.2) }, mask: NOWHERE },
        { logits: { 2: logitOf(0.9) }, mask: NOWHERE },
        { logits: { 1: logitOf(0.31) }, mask: NOWHERE },
      ],
      SHAPE,
    );
    expect(foundQueries(outputs, PERSON)).toEqual([0, 3]);
  });

  it('does not keep a query exactly at the threshold', () => {
    const outputs = outputsOf([{ logits: { 1: 0 }, mask: NOWHERE }], SHAPE);
    expect(
      foundQueries(outputs, { classes: [1], minimumProbability: 0.5 }),
    ).toEqual([]);
    expect(
      foundQueries(outputs, { classes: [1], minimumProbability: 0.49 }),
    ).toEqual([0]);
  });

  it('keeps a query that is any of the wanted classes', () => {
    const outputs = outputsOf(
      [
        { logits: { 3: 2 }, mask: NOWHERE },
        { logits: { 0: 2 }, mask: NOWHERE },
        { logits: { 2: 2 }, mask: NOWHERE },
      ],
      SHAPE,
    );
    expect(
      foundQueries(outputs, { classes: [2, 3], minimumProbability: 0.5 }),
    ).toEqual([0, 2]);
  });

  it('works out the class slots per query from the outputs', () => {
    const outputs = outputsOf(
      [
        { logits: { 5: 3 }, mask: [-1] },
        { logits: { 6: 3 }, mask: [-1] },
      ],
      { slots: 7, maskSide: 1 },
    );
    expect(
      foundQueries(outputs, { classes: [6], minimumProbability: 0.5 }),
    ).toEqual([1]);
  });
});

describe('paintInstances', () => {
  it("marks where a found instance's mask logit is positive, at the region's place, and nothing at exactly 0", () => {
    const into = blank(4, 3);
    const outputs = outputsOf(
      [{ logits: { 1: 3 }, mask: [2, 0, -1, 0.5] }],
      SHAPE,
    );
    paintInstances(into, outputs, {
      ...PERSON,
      region: { x: 1, y: 1, width: 2, height: 2 },
    });
    expect(Array.from(into.data)).toEqual([
      ...[0, 0, 0, 0],
      ...[0, 255, 0, 0],
      ...[0, 0, 255, 0],
    ]);
  });

  it('leaves out an instance the model is not sure enough of', () => {
    const into = blank(2, 2);
    const outputs = outputsOf(
      [{ logits: { 1: -3 }, mask: [5, 5, 5, 5] }],
      SHAPE,
    );
    paintInstances(into, outputs, {
      ...PERSON,
      region: { x: 0, y: 0, width: 2, height: 2 },
    });
    expect(Array.from(into.data)).toEqual([0, 0, 0, 0]);
  });

  it('stretches the mask bilinearly onto the region', () => {
    const into = blank(4, 2);
    // The left column inside, the right outside: across 4 pixels the logits run 1, 0.5, -0.5, -1.
    const outputs = outputsOf(
      [{ logits: { 1: 3 }, mask: [1, -1, 1, -1] }],
      SHAPE,
    );
    paintInstances(into, outputs, {
      ...PERSON,
      region: { x: 0, y: 0, width: 4, height: 2 },
    });
    expect(Array.from(into.data)).toEqual([255, 255, 0, 0, 255, 255, 0, 0]);
  });

  it('adds instances up and keeps what was marked before', () => {
    const into = { width: 2, height: 2, data: Uint8Array.from([0, 0, 0, 255]) };
    const outputs = outputsOf(
      [
        { logits: { 1: 3 }, mask: [1, -1, -1, -1] },
        { logits: { 1: 3 }, mask: [-1, 1, -1, -1] },
      ],
      SHAPE,
    );
    paintInstances(into, outputs, {
      ...PERSON,
      region: { x: 0, y: 0, width: 2, height: 2 },
    });
    expect(Array.from(into.data)).toEqual([255, 255, 0, 255]);
  });

  describe('merging the passes', () => {
    const query = fc.record({
      logits: fc.record({ 1: fc.double({ min: -4, max: 4, noNaN: true }) }),
      mask: fc.array(fc.double({ min: -2, max: 2, noNaN: true }), {
        minLength: 9,
        maxLength: 9,
      }),
    });
    const pass = fc.record({
      queries: fc.array(query, { minLength: 1, maxLength: 3 }),
      region: fc.record({
        x: fc.integer({ min: 0, max: 6 }),
        y: fc.integer({ min: 0, max: 6 }),
        width: fc.integer({ min: 1, max: 6 }),
        height: fc.integer({ min: 1, max: 6 }),
      }),
    });
    const painted = (passes: readonly { queries: Query[]; region: Rect }[]) => {
      const into = blank(12, 12);
      for (const { queries, region } of passes)
        paintInstances(into, outputsOf(queries, { slots: 2, maskSide: 3 }), {
          ...PERSON,
          region,
        });
      return Array.from(into.data);
    };

    it('of one instance is that instance, cut out at its region', () => {
      fc.assert(
        fc.property(query, pass, (one, { region }) => {
          const whole = painted([{ queries: [one], region }]);
          const alone = blank(region.width, region.height);
          paintInstances(alone, outputsOf([one], { slots: 2, maskSide: 3 }), {
            ...PERSON,
            region: { x: 0, y: 0, width: region.width, height: region.height },
          });
          whole.forEach((value, at) => {
            const x = (at % 12) - region.x;
            const y = Math.floor(at / 12) - region.y;
            const inside =
              x >= 0 && y >= 0 && x < region.width && y < region.height;
            expect(value).toBe(inside ? alone.data[y * region.width + x] : 0);
          });
        }),
      );
    });

    it('is the same in any order, and painting a pass again changes nothing', () => {
      fc.assert(
        fc.property(pass, pass, (first, second) => {
          expect(painted([first, second])).toEqual(painted([second, first]));
          expect(painted([first, first])).toEqual(painted([first]));
        }),
      );
    });
  });
});
