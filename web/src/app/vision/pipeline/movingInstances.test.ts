import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { solidImage, withRect } from '../effects/effects.test-support';
import { unionMask } from '../effects/instances';
import type { FoundInstances } from '../effects/instanceMask';
import { identityHomography } from '../geometry/homography';
import type { Homography, Rect } from '../types';
import {
  isMover,
  placeInstances,
  SEARCH_FLOOR,
  sortInstances,
  SURE_SCORE,
  type JudgedInstance,
} from './movingInstances';
import {
  frameDeviation,
  medianFrame,
  MIN_JUDGED_AREA,
  STATIC_LEVEL,
  temporalDeviation,
} from './staticMovers';

const W = 80;
const H = 40;
const FRAMES = 9;
const STATUE: Rect = { x: 4, y: 10, width: 12, height: 20 };
// Right beside the statue in the first frame, then 7 px further on in each: no pixel of it is in two frames.
const walkerAt = (frame: number): Rect => ({
  x: 16 + frame * 7,
  y: 10,
  width: 6,
  height: 20,
});

/** Nine frames of a grey street: a statue that never changes, and a walker who passes every pixel once. */
const frames = Array.from({ length: FRAMES }, (_, frame) =>
  withRect(
    withRect(solidImage(W, H, [120, 120, 120]), STATUE, [200, 190, 170]),
    walkerAt(frame),
    [30, 30, 30],
  ),
);
const median = medianFrame(frames);
const change = temporalDeviation(frames, median);

const instance = (bounds: Rect, score: number) => ({
  bounds,
  data: new Uint8Array(bounds.width * bounds.height).fill(255),
  score,
});
const found = (
  ...instances: ReturnType<typeof instance>[]
): FoundInstances => ({ width: W, height: H, instances });
const inFrame = (frame: number) => ({
  size: { width: W, height: H },
  motion: frameDeviation(frames[frame], median),
  change,
});
/** The detections of `photo`, moved through `homography` onto the reference. */
const placed = (photo: FoundInstances, homography = identityHomography()) =>
  placeInstances(photo, homography);
const at = (x: number, y: number) => y * W + x;

const judged = (overrides: Partial<JudgedInstance>): JudgedInstance => ({
  score: 0.9,
  area: MIN_JUDGED_AREA,
  motion: 0,
  change: 0,
  ...overrides,
});

describe('isMover', () => {
  it('takes whatever moves in its own frame, from the static level on, however unsure the model is', () => {
    expect(isMover(judged({ score: 0.11, motion: STATIC_LEVEL }))).toBe(true);
    expect(isMover(judged({ score: 0.11, motion: STATIC_LEVEL - 0.1 }))).toBe(
      false,
    );
  });

  it('takes a detection the model is sure of whose pixels change between the frames, from the static level on', () => {
    expect(isMover(judged({ change: STATIC_LEVEL }))).toBe(true);
    expect(isMover(judged({ change: STATIC_LEVEL - 0.1 }))).toBe(false);
  });

  it('takes a sure detection too small to judge, but never an unsure one that does not move', () => {
    const small = { area: MIN_JUDGED_AREA - 1 };
    expect(isMover(judged(small))).toBe(true);
    expect(isMover(judged({ ...small, score: SURE_SCORE }))).toBe(false);
    expect(isMover(judged({ ...small, score: SURE_SCORE + 0.01 }))).toBe(true);
  });

  it('counts a score of exactly the sure score as unsure: its change does not make it a mover', () => {
    expect(isMover(judged({ score: SURE_SCORE, change: 40 }))).toBe(false);
  });

  it('searches below the sure score, so that motion has something to confirm', () => {
    expect(SEARCH_FLOOR).toBeLessThan(SURE_SCORE);
  });
});

describe('placeInstances', () => {
  it('lays every detection of a photo onto the reference, with its score', () => {
    const box = { x: 5, y: 3, width: 2, height: 1 };
    const back: Homography = Float64Array.from([1, 0, -4, 0, 1, 2, 0, 0, 1]);
    expect(placed(found(instance(box, 0.4), instance(box, 0.7)), back)).toEqual(
      [
        { score: 0.4, pixels: Uint32Array.of(at(1, 5), at(2, 5)) },
        { score: 0.7, pixels: Uint32Array.of(at(1, 5), at(2, 5)) },
      ],
    );
  });
});

describe('sortInstances', () => {
  it('keeps a lone walker the burst-wide change would call still: one frame in nine is far from the median', () => {
    const walker = walkerAt(0);
    expect(change[at(walker.x + 1, walker.y + 1)]).toBeLessThan(STATIC_LEVEL);
    const sorted = sortInstances(
      placed(found(instance(walker, 0.9))),
      inFrame(0),
    );
    expect(sorted.moving.data[at(walker.x + 1, walker.y + 1)]).toBe(255);
    expect(sorted.still.data.every((value) => value === 0)).toBe(true);
  });

  it('judges each detection on its own: the statue beside the walker stays out of the movers', () => {
    const sorted = sortInstances(
      placed(found(instance(STATUE, 0.9), instance(walkerAt(0), 0.9))),
      inFrame(0),
    );
    expect(sorted.moving.data[at(STATUE.x + 1, STATUE.y + 1)]).toBe(0);
    expect(sorted.still.data[at(STATUE.x + 1, STATUE.y + 1)]).toBe(255);
    expect(sorted.moving.data[at(walkerAt(0).x + 1, 15)]).toBe(255);
  });

  it('keeps a walker the model is unsure of, and drops a statue it is unsure of altogether', () => {
    const sorted = sortInstances(
      placed(found(instance(STATUE, 0.2), instance(walkerAt(4), 0.2))),
      inFrame(4),
    );
    expect(sorted.moving.data[at(walkerAt(4).x + 1, 15)]).toBe(255);
    expect(sorted.moving.data[at(STATUE.x + 1, 15)]).toBe(0);
    expect(sorted.still.data.every((value) => value === 0)).toBe(true);
  });

  it('counts a still detection scored exactly the sure score as unsure: neither a mover nor still', () => {
    const sorted = sortInstances(
      placed(found(instance(STATUE, SURE_SCORE))),
      inFrame(0),
    );
    expect(sorted.still.data.every((value) => value === 0)).toBe(true);
    expect(sorted.moving.data.every((value) => value === 0)).toBe(true);
  });

  it('judges a detection where its frame lays it on the reference', () => {
    // The walker of frame 2, found 5 px further right in a photo the transform shifts back by 5 px.
    const shifted = { ...walkerAt(2), x: walkerAt(2).x + 5 };
    const back: Homography = Float64Array.from([1, 0, -5, 0, 1, 0, 0, 0, 1]);
    const sorted = sortInstances(
      placed(found(instance(shifted, 0.2)), back),
      inFrame(2),
    );
    expect(sorted.moving.data[at(walkerAt(2).x, 15)]).toBe(255);
    expect(sorted.moving.data[at(shifted.x + walkerAt(2).width, 15)]).toBe(0);
  });

  it('treats a detection laid wholly off the reference as nothing to judge', () => {
    const away: Homography = Float64Array.from([1, 0, 500, 0, 1, 0, 0, 0, 1]);
    for (const score of [0.2, 0.9]) {
      const sorted = sortInstances(
        placed(found(instance(walkerAt(0), score)), away),
        inFrame(0),
      );
      expect(sorted.moving.data.every((value) => value === 0)).toBe(true);
      expect(sorted.still.data.every((value) => value === 0)).toBe(true);
    }
  });

  it('answers empty masks of the photo size for a photo with nothing found', () => {
    const sorted = sortInstances(placed(found()), inFrame(0));
    expect(sorted.moving).toMatchObject({ width: W, height: H });
    expect(sorted.still.data).toHaveLength(W * H);
    expect(sorted.moving.data.every((value) => value === 0)).toBe(true);
  });

  it('marks no pixel, moving or still, that no detection covers', () => {
    const rect = fc.record({
      x: fc.integer({ min: 0, max: W - 2 }),
      y: fc.integer({ min: 0, max: H - 2 }),
      width: fc.integer({ min: 1, max: 20 }),
      height: fc.integer({ min: 1, max: 20 }),
    });
    const detection = fc.record({
      bounds: rect.map((r) => ({
        ...r,
        width: Math.min(r.width, W - r.x),
        height: Math.min(r.height, H - r.y),
      })),
      score: fc.double({ min: 0.11, max: 1, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.array(detection, { maxLength: 4 }),
        fc.integer({ min: 0, max: FRAMES - 1 }),
        (detections, frame) => {
          const photo = found(
            ...detections.map(({ bounds, score }) => instance(bounds, score)),
          );
          const all = unionMask(photo);
          const { moving, still } = sortInstances(
            placed(photo),
            inFrame(frame),
          );
          return moving.data.every(
            (value, pixel) =>
              (value === 0 || all.data[pixel] === 255) &&
              (still.data[pixel] === 0 || all.data[pixel] === 255),
          );
        },
      ),
    );
  });
});
