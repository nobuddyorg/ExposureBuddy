import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { rectMask } from '../effects/effects.test-support';
import type { GrayImage, Rect } from '../types';
import {
  type PeopleScores,
  addPeopleScores,
  falsePositiveShare,
  maskIoU,
  scorePeople,
  sizeBucket,
} from './personScores';

const WIDTH = 48;
const HEIGHT = 32;
const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
const maskOf = (...rects: Rect[]): GrayImage => {
  const data = new Uint8Array(WIDTH * HEIGHT);
  for (const each of rects)
    rectMask(WIDTH, HEIGHT, each).data.forEach((value, at) => {
      if (value > 0) data[at] = 255;
    });
  return { width: WIDTH, height: HEIGHT, data };
};
const empty = maskOf();

describe('sizeBucket', () => {
  it.each([
    ['near from a quarter of the shorter side', rect(0, 0, 1, 8), 'near'],
    ['near by its width as well', rect(0, 0, 8, 1), 'near'],
    ['mid just below a quarter', rect(0, 0, 3, 7), 'mid'],
    ['mid from a sixteenth', rect(0, 0, 1, 2), 'mid'],
    ['far below a sixteenth', rect(0, 0, 1, 1), 'far'],
  ])('is %s', (_, person, bucket) => {
    expect(sizeBucket(maskOf(person))).toBe(bucket);
  });

  it('measures against the shorter side, in either orientation', () => {
    const portrait = rectMask(HEIGHT, WIDTH, rect(0, 0, 1, 8));
    expect(sizeBucket(portrait)).toBe('near');
  });

  it('refuses a person without pixels', () => {
    expect(() => sizeBucket(empty)).toThrow('A labelled person has no pixels.');
  });
});

describe('scorePeople', () => {
  // Five people (near, two mid, two far), a must-not area partly behind the near one, and one stray marked pixel.
  const people = [
    maskOf(rect(0, 0, 3, 8)),
    maskOf(rect(10, 0, 2, 4)),
    maskOf(rect(20, 0, 2, 3)),
    maskOf(rect(30, 0, 1, 1)),
    maskOf(rect(40, 0, 1, 1)),
  ];
  const mustNot = maskOf(rect(0, 20, 10, 2), rect(0, 6, 3, 4));
  const marked = maskOf(
    rect(0, 0, 3, 8),
    rect(10, 0, 2, 2),
    rect(20, 0, 2, 1),
    rect(40, 0, 1, 1),
    rect(0, 20, 5, 1),
    rect(0, 8, 3, 1),
    rect(47, 31, 1, 1),
  );
  // Scored inside each test, so the mutation run sees which test covers what.
  const score = () => scorePeople(marked, { people, mustNot });

  it('finds a person whose pixels are at least half marked, by size', () => {
    expect(score().recall).toEqual({
      near: { found: 1, total: 1 },
      mid: { found: 1, total: 2 },
      far: { found: 1, total: 2 },
    });
  });

  it('counts the pixels of the photo, the people, the marks and the must-not area outside the people', () => {
    const scores = score();
    expect(scores.pixels).toEqual({
      photo: WIDTH * HEIGHT,
      people: 40,
      marked: 40,
      markedOnPeople: 31,
      mustNot: 26,
      markedOnMustNot: 8,
    });
    expect(maskIoU(scores)).toBe(31 / 49);
    expect(falsePositiveShare(scores)).toBe(9 / (WIDTH * HEIGHT));
  });

  it('takes 128 and more as set, in the marks and in the labels', () => {
    const faint = (value: number): GrayImage => ({
      ...empty,
      data: empty.data.map((_, at) => (at < 4 ? value : 0)),
    });
    const strong = scorePeople(faint(128), {
      people: [faint(128)],
      mustNot: empty,
    });
    expect(strong.pixels).toMatchObject({
      people: 4,
      marked: 4,
      markedOnPeople: 4,
    });
    expect(strong.recall.mid.found).toBe(1);
    const weak = scorePeople(faint(127), {
      people: [maskOf(rect(0, 0, 4, 1))],
      mustNot: faint(127),
    });
    expect(weak.pixels).toMatchObject({ marked: 0, mustNot: 0 });
    expect(weak.recall.mid.found).toBe(0);
    const unmarked = scorePeople(empty, {
      people: [faint(128)],
      mustNot: empty,
    });
    expect(unmarked.recall.mid).toEqual({ found: 0, total: 1 });
    const statue = scorePeople(faint(128), { people: [], mustNot: faint(128) });
    expect(statue.pixels).toMatchObject({ mustNot: 4, markedOnMustNot: 4 });
  });

  it('counts a pixel two people share once', () => {
    const overlapping = scorePeople(empty, {
      people: [maskOf(rect(0, 0, 4, 4)), maskOf(rect(2, 0, 4, 4))],
      mustNot: empty,
    });
    expect(overlapping.pixels.people).toBe(24);
    expect(overlapping.recall.mid.total).toBe(2);
  });

  it('refuses a person or a must-not mask of another size', () => {
    const small = rectMask(4, 4, rect(0, 0, 1, 1));
    expect(() =>
      scorePeople(empty, { people: [small], mustNot: empty }),
    ).toThrow('A 4 × 4 mask against a 48 × 32 one.');
    expect(() => scorePeople(empty, { people: [], mustNot: small })).toThrow(
      'A 4 × 4 mask against a 48 × 32 one.',
    );
    const narrow = rectMask(4, HEIGHT, rect(0, 0, 1, 1));
    expect(() =>
      scorePeople(empty, { people: [narrow], mustNot: empty }),
    ).toThrow('A 4 × 32 mask against a 48 × 32 one.');
    const tall = rectMask(WIDTH, 4, rect(0, 0, 1, 1));
    expect(() =>
      scorePeople(empty, { people: [tall], mustNot: empty }),
    ).toThrow('A 48 × 4 mask against a 48 × 32 one.');
  });

  it('scores marks that are exactly the people as perfect', () => {
    const anyRect = fc
      .record({
        x: fc.nat(WIDTH - 1),
        y: fc.nat(HEIGHT - 1),
        width: fc.integer({ min: 1, max: 12 }),
        height: fc.integer({ min: 1, max: 12 }),
      })
      .map(({ x, y, width, height }) =>
        rect(x, y, Math.min(width, WIDTH - x), Math.min(height, HEIGHT - y)),
      );
    fc.assert(
      fc.property(
        fc.array(anyRect, { minLength: 1, maxLength: 6 }),
        (rects) => {
          const exact = scorePeople(maskOf(...rects), {
            people: rects.map((each) => maskOf(each)),
            mustNot: empty,
          });
          const { near, mid, far } = exact.recall;
          expect(near.found + mid.found + far.found).toBe(rects.length);
          expect(maskIoU(exact)).toBe(1);
          expect(falsePositiveShare(exact)).toBe(0);
        },
      ),
    );
  });
});

describe('maskIoU', () => {
  const pixels = {
    photo: 100,
    people: 0,
    marked: 0,
    markedOnPeople: 0,
    mustNot: 0,
    markedOnMustNot: 0,
  };
  const recall = {
    near: { found: 0, total: 0 },
    mid: { found: 0, total: 0 },
    far: { found: 0, total: 0 },
  };

  it('is 1 when nobody is labelled and nothing is marked', () => {
    expect(maskIoU({ recall, pixels })).toBe(1);
  });

  it('is 0 when the marks miss every person', () => {
    expect(
      maskIoU({ recall, pixels: { ...pixels, people: 5, marked: 3 } }),
    ).toBe(0);
  });
});

describe('addPeopleScores', () => {
  const scores = (base: number): PeopleScores => ({
    recall: {
      near: { found: base, total: base + 1 },
      mid: { found: base + 2, total: base + 3 },
      far: { found: base + 4, total: base + 5 },
    },
    pixels: {
      photo: base + 6,
      people: base + 7,
      marked: base + 8,
      markedOnPeople: base + 9,
      mustNot: base + 10,
      markedOnMustNot: base + 11,
    },
  });

  it('adds every count of two photos', () => {
    expect(addPeopleScores(scores(1), scores(20))).toEqual({
      recall: {
        near: { found: 21, total: 23 },
        mid: { found: 25, total: 27 },
        far: { found: 29, total: 31 },
      },
      pixels: {
        photo: 33,
        people: 35,
        marked: 37,
        markedOnPeople: 39,
        mustNot: 41,
        markedOnMustNot: 43,
      },
    });
  });
});
