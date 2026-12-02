import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Rect } from '../types';
import {
  addInstance,
  findInstances,
  foundQueries,
  includedMask,
  isSureEnough,
  readingOrder,
  SAME_INSTANCE_SHARE,
  type SegmentationOutputs,
  unionMask,
} from './instances';
import type { FoundInstances, InstanceMask } from './instanceMask';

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

/** A solid instance over `bounds`. */
const block = (bounds: Rect): InstanceMask => ({
  score: 0.9,
  bounds,
  data: new Uint8Array(bounds.width * bounds.height).fill(255),
});
/** One bar at any size: no share is smaller than 0. */
const ANY_SIZE = { share: 0, minimumProbability: 1 };
const PERSON = { classes: [1], minimumProbability: 0.3, small: ANY_SIZE };
/** Under a third of the region read, a person counts from 0.2. */
const SMALL_PERSON = {
  ...PERSON,
  small: { share: 1 / 3, minimumProbability: 0.2 },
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
