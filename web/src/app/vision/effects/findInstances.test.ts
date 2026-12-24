import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Rect } from '../types';
import { bilinearTaps, sampleBilinear } from './bilinear';
import {
  findInstances,
  foundQueries,
  isSureEnough,
  positiveBounds,
  type SegmentationOutputs,
} from './findInstances';
import { addInstance, includedMask } from './instances';
import type { InstanceMask } from './instanceMask';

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

/** One bar at any size: no share is smaller than 0. */
const ANY_SIZE = { share: 0, minimumProbability: 1 };
const PERSON = { classes: [1], minimumProbability: 0.3, small: ANY_SIZE };
/** Under a third of the region read, a person counts from 0.2. */
const SMALL_PERSON = {
  ...PERSON,
  small: { share: 1 / 3, minimumProbability: 0.2 },
};
/** From three quarters of the region on, a person counts from 0.4 only. */
const LARGE_PERSON = {
  ...SMALL_PERSON,
  large: { share: 3 / 4, minimumProbability: 0.4 },
};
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
      foundQueries(outputs, {
        classes: [1],
        minimumProbability: 0.5,
        small: ANY_SIZE,
      }),
    ).toEqual([]);
    expect(
      foundQueries(outputs, {
        classes: [1],
        minimumProbability: 0.49,
        small: ANY_SIZE,
      }),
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
      foundQueries(outputs, {
        classes: [2, 3],
        minimumProbability: 0.5,
        small: ANY_SIZE,
      }),
    ).toEqual([0, 2]);
  });

  it('keeps the queries that pass the lower of the two bars, since their size is not known yet', () => {
    const outputs = outputsOf(
      [
        { logits: { 1: logitOf(0.25) }, mask: NOWHERE },
        { logits: { 1: logitOf(0.15) }, mask: NOWHERE },
      ],
      SHAPE,
    );
    expect(foundQueries(outputs, SMALL_PERSON)).toEqual([0]);
    expect(
      foundQueries(outputs, {
        ...PERSON,
        minimumProbability: 0.2,
        small: { share: 1, minimumProbability: 0.4 },
      }),
    ).toEqual([0]);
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
      foundQueries(outputs, {
        classes: [6],
        minimumProbability: 0.5,
        small: ANY_SIZE,
      }),
    ).toEqual([1]);
  });
});

describe('positiveBounds', () => {
  it('holds every logit above 0 and none at exactly 0', () => {
    const logits = Float32Array.of(
      ...[0, 0, 0, 0],
      ...[0, 0, 2, 0],
      ...[0, 0.1, -1, 0],
      ...[0, 0, 0, 0],
    );
    expect(positiveBounds(logits, 4)).toEqual({
      x: 1,
      y: 1,
      width: 2,
      height: 2,
    });
  });

  it('is null when no logit is above 0', () => {
    expect(positiveBounds(Float32Array.of(0, -1, 0, -2), 2)).toBeNull();
  });
});

describe('isSureEnough', () => {
  it('holds an instance under the small share to the small bar, and any larger one to the main bar', () => {
    expect(isSureEnough(SMALL_PERSON, { score: 0.25, share: 0.3 })).toBe(true);
    expect(isSureEnough(SMALL_PERSON, { score: 0.25, share: 1 / 3 })).toBe(
      false,
    );
    expect(isSureEnough(SMALL_PERSON, { score: 0.31, share: 1 / 3 })).toBe(
      true,
    );
  });

  it('does not keep an instance exactly at its bar', () => {
    expect(isSureEnough(SMALL_PERSON, { score: 0.2, share: 0.1 })).toBe(false);
    expect(isSureEnough(SMALL_PERSON, { score: 0.3, share: 0.5 })).toBe(false);
    expect(isSureEnough(LARGE_PERSON, { score: 0.4, share: 0.8 })).toBe(false);
  });

  it('holds an instance from the large share on to the large bar, where there is one', () => {
    expect(isSureEnough(LARGE_PERSON, { score: 0.35, share: 0.75 })).toBe(
      false,
    );
    expect(isSureEnough(LARGE_PERSON, { score: 0.41, share: 0.75 })).toBe(true);
    expect(isSureEnough(LARGE_PERSON, { score: 0.35, share: 0.74 })).toBe(true);
    expect(isSureEnough(LARGE_PERSON, { score: 0.25, share: 0.3 })).toBe(true);
    expect(isSureEnough(SMALL_PERSON, { score: 0.35, share: 1 })).toBe(true);
  });
});

/** The instances `findInstances` reads off one pass over `region`, added up over a `width × height` photo. */
function marked(
  width: number,
  height: number,
  passes: readonly { outputs: SegmentationOutputs; region: Rect }[],
): number[] {
  const instances = passes.flatMap(({ outputs, region }) =>
    findInstances(outputs, { ...PERSON, region }),
  );
  return Array.from(includedMask({ width, height, instances }, []).data);
}

describe('findInstances', () => {
  it("marks where a found instance's mask logit is positive, cut to its bounds at the region's place, and nothing at exactly 0", () => {
    const outputs = outputsOf(
      [{ logits: { 1: 3 }, mask: [2, 0, -1, 0.5] }],
      SHAPE,
    );
    expect(
      findInstances(outputs, {
        ...PERSON,
        region: { x: 1, y: 1, width: 2, height: 2 },
      }),
    ).toEqual([
      {
        bounds: { x: 1, y: 1, width: 2, height: 2 },
        data: Uint8Array.of(255, 0, 0, 255),
        score: 1 / (1 + Math.exp(-3)),
      },
    ]);
  });

  it('cuts an instance to the rows and columns it covers', () => {
    // Inside in the top right cell only: across 4 × 4 pixels, the top two rows' right two columns.
    const outputs = outputsOf(
      [{ logits: { 1: 3 }, mask: [-1, 1, -1, -1] }],
      SHAPE,
    );
    expect(
      findInstances(outputs, {
        ...PERSON,
        region: { x: 10, y: 20, width: 4, height: 4 },
      }),
    ).toEqual([
      {
        bounds: { x: 12, y: 20, width: 2, height: 2 },
        data: Uint8Array.of(255, 255, 255, 255),
        score: 1 / (1 + Math.exp(-3)),
      },
    ]);
  });

  it('scores an instance by the likeliest of the wanted classes, whatever the other slots say', () => {
    const outputs = outputsOf(
      [
        {
          logits: { 0: 9, 1: logitOf(0.4), 2: logitOf(0.7) },
          mask: [1, 1, 1, 1],
        },
      ],
      SHAPE,
    );
    const [found] = findInstances(outputs, {
      classes: [1, 2, 3],
      minimumProbability: 0.3,
      small: ANY_SIZE,
      region: { x: 0, y: 0, width: 2, height: 2 },
    });
    expect(found.score).toBeCloseTo(0.7, 6);
  });

  it('leaves out an instance the model is not sure enough of, and one with no pixel inside', () => {
    const outputs = outputsOf(
      [
        { logits: { 1: -3 }, mask: [5, 5, 5, 5] },
        { logits: { 1: 3 }, mask: [-1, -1, -1, -1] },
      ],
      SHAPE,
    );
    expect(
      findInstances(outputs, {
        ...PERSON,
        region: { x: 0, y: 0, width: 2, height: 2 },
      }),
    ).toEqual([]);
  });

  it('keeps an unsure instance only when it covers little of the region the pass read', () => {
    // A quarter of the 4 × 4 region against all of it, both at 0.25: between the small bar and the main one.
    const outputs = outputsOf(
      [
        { logits: { 1: logitOf(0.25) }, mask: [1, -1, -1, -1] },
        { logits: { 1: logitOf(0.25) }, mask: [1, 1, 1, 1] },
      ],
      SHAPE,
    );
    expect(
      findInstances(outputs, {
        ...SMALL_PERSON,
        region: { x: 0, y: 0, width: 4, height: 4 },
      }).map((instance) => instance.bounds),
    ).toEqual([{ x: 0, y: 0, width: 2, height: 2 }]);
  });

  it('weighs an instance against the whole region the pass read, not the part it lies in', () => {
    // The top left of 3 × 3 cells: on a 6 × 6 region its 2 × 2 pixels are a ninth, and all of the part near them.
    const outputs = outputsOf(
      [
        {
          logits: { 1: logitOf(0.25) },
          mask: [1, ...new Array<number>(8).fill(-1)],
        },
      ],
      { slots: 4, maskSide: 3 },
    );
    const at = (share: number) =>
      findInstances(outputs, {
        ...PERSON,
        small: { share, minimumProbability: 0.2 },
        region: { x: 0, y: 0, width: 6, height: 6 },
      });
    expect(at(0.12)).toHaveLength(1);
    expect(at(1 / 9)).toEqual([]);
  });

  it('marks what stretching every logit over the whole region would, wherever the instance lies', () => {
    const size = fc.integer({ min: 1, max: 20 });
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }).chain((maskSide) =>
          fc.record({
            maskSide: fc.constant(maskSide),
            // Mostly outside, as a mask is: whole numbers, so some lie at exactly 0.
            mask: fc.array(fc.integer({ min: -5, max: 2 }), {
              minLength: maskSide ** 2,
              maxLength: maskSide ** 2,
            }),
          }),
        ),
        fc.record({ x: fc.nat(9), y: fc.nat(9), width: size, height: size }),
        ({ maskSide, mask }, region) => {
          const outputs = outputsOf([{ logits: { 1: 3 }, mask }], {
            slots: 2,
            maskSide,
          });
          const read = (y: number, x: number) => mask[y * maskSide + x];
          const columns = bilinearTaps(region.width, maskSide);
          const expected = bilinearTaps(region.height, maskSide).flatMap(
            (row) =>
              columns.map((column) =>
                sampleBilinear(read, row, column) > 0 ? 255 : 0,
              ),
          );
          const instances = findInstances(outputs, { ...PERSON, region });
          const photo = includedMask({ width: 30, height: 30, instances }, []);
          const inRegion = expected.map(
            (_, at) =>
              photo.data[
                (region.y + Math.floor(at / region.width)) * 30 +
                  region.x +
                  (at % region.width)
              ],
          );
          expect(inRegion).toEqual(expected);
          expect(photo.data.filter((value) => value > 0)).toHaveLength(
            expected.filter((value) => value > 0).length,
          );
        },
      ),
    );
  });

  it('stretches the mask bilinearly onto the region', () => {
    // The left column inside, the right outside: across 4 pixels the logits run 1, 0.5, -0.5, -1.
    const outputs = outputsOf(
      [{ logits: { 1: 3 }, mask: [1, -1, 1, -1] }],
      SHAPE,
    );
    expect(
      marked(4, 2, [{ outputs, region: { x: 0, y: 0, width: 4, height: 2 } }]),
    ).toEqual([255, 255, 0, 0, 255, 255, 0, 0]);
  });

  it('keeps every instance of a pass apart, in query order', () => {
    const outputs = outputsOf(
      [
        { logits: { 1: 3 }, mask: [1, -1, -1, -1] },
        { logits: { 1: 3 }, mask: [-1, 1, -1, -1] },
      ],
      SHAPE,
    );
    expect(
      findInstances(outputs, {
        ...PERSON,
        region: { x: 0, y: 0, width: 2, height: 2 },
      }).map((instance) => instance.bounds),
    ).toEqual([
      { x: 0, y: 0, width: 1, height: 1 },
      { x: 1, y: 0, width: 1, height: 1 },
    ]);
  });

  describe('over several passes', () => {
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
    const passOf = ({
      queries,
      region,
    }: {
      queries: Query[];
      region: Rect;
    }) => ({
      outputs: outputsOf(queries, { slots: 2, maskSide: 3 }),
      region,
    });

    it('of one instance is that instance, cut out at its region', () => {
      fc.assert(
        fc.property(query, pass, (one, { region }) => {
          const whole = marked(12, 12, [passOf({ queries: [one], region })]);
          const alone = marked(region.width, region.height, [
            passOf({
              queries: [one],
              region: { ...region, x: 0, y: 0 },
            }),
          ]);
          whole.forEach((value, at) => {
            const x = (at % 12) - region.x;
            const y = Math.floor(at / 12) - region.y;
            const inside =
              x >= 0 && y >= 0 && x < region.width && y < region.height;
            expect(value).toBe(inside ? alone[y * region.width + x] : 0);
          });
        }),
      );
    });

    it('adds up the same in any order, and merging keeps every pixel any pass marked', () => {
      fc.assert(
        fc.property(pass, pass, (first, second) => {
          const passes = [passOf(first), passOf(second)];
          expect(marked(12, 12, passes)).toEqual(
            marked(12, 12, [...passes].reverse()),
          );
          const merged = passes
            .flatMap(({ outputs, region }) =>
              findInstances(outputs, { ...PERSON, region }),
            )
            .reduce<InstanceMask[]>(addInstance, []);
          expect(
            Array.from(
              includedMask({ width: 12, height: 12, instances: merged }, [])
                .data,
            ),
          ).toEqual(marked(12, 12, passes));
        }),
      );
    });
  });
});
