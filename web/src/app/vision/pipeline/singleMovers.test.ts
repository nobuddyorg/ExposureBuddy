import { describe, expect, it } from 'vitest';

import { containsPoint } from '../containsPoint';
import { rectMask, solidImage } from '../effects/effects.test-support';
import type { FoundInstances } from '../effects/instanceMask';
import { identityHomography } from '../geometry/homography';
import { translationHomography } from '../geometry/homography.test-support';
import type { GrayImage, Rect, RgbaImage } from '../types';
import { createMoversService } from './singleMovers';

// What counts as a mover when the photos differ in exposure, or too few of them show the scene: the judging behind movers-masks.

const SIZE = { width: 120, height: 80 };
const STATUE: Rect = { x: 10, y: 10, width: 20, height: 40 };
const STATUE_LEVEL = 220;

/** Something in one photo: where, how it turns the scene's level into its own, and the score the model gives it (none: it misses it). */
interface Thing {
  readonly at: Rect;
  readonly level: (scene: number) => number;
  readonly score?: number;
}

interface Shot {
  readonly things: readonly Thing[];
  /** What the camera's metering did to the whole photo. */
  readonly exposure?: number;
  /** How far right of the reference's left edge the photo starts. */
  readonly from?: number;
}

const statue: Thing = { at: STATUE, level: () => STATUE_LEVEL, score: 0.8 };

function photoOf({ things, exposure = 1, from = 0 }: Shot): RgbaImage {
  const image = solidImage(SIZE.width, SIZE.height, [0, 0, 0]);
  for (let pixel = 0; pixel < SIZE.width * SIZE.height; pixel += 1) {
    const point = {
      x: from + (pixel % SIZE.width),
      y: Math.floor(pixel / SIZE.width),
    };
    const scene = 90 + point.x;
    const level = things
      .filter(({ at }) => containsPoint(at, point))
      .reduce((under, thing) => thing.level(under), scene);
    const seen = level * exposure;
    image.data.set([seen, seen, seen], pixel * 4);
  }
  return image;
}

const foundIn = ({ things }: Shot): FoundInstances => ({
  ...SIZE,
  instances: things.flatMap(({ at, score }) =>
    score === undefined
      ? []
      : [
          {
            bounds: at,
            data: new Uint8Array(at.width * at.height).fill(255),
            score,
          },
        ],
  ),
});

const unused = () => Promise.reject(new Error('unused'));

/** The masks for photos the camera took without moving, `reference` of them the one the others are matched to. */
async function judge(shots: readonly Shot[], reference = 0) {
  const { findMovers } = createMoversService(
    { decode: unused, decodeAt: unused, segmentMovers: unused },
    () => {},
  );
  const { response } = await findMovers({
    type: 'movers-masks',
    id: 1,
    items: shots.map(({ from = 0 }) => ({
      file: new Blob([]),
      homography: translationHomography(from, 0),
    })),
    reference,
    working: SIZE,
    searched: { images: shots.map(photoOf), found: shots.map(foundIn) },
  });
  if (response.type !== 'movers-masked') throw new Error('wrong response');
  return response;
}

/** The photos whose mask marks the middle of `at`. */
const markedIn = (masks: readonly GrayImage[], at: Rect) =>
  masks.flatMap((mask, index) => {
    const pixel = (at.y + at.height / 2) * SIZE.width + at.x + at.width / 2;
    return mask.data[pixel] === 255 ? [index] : [];
  });

const pixelsIn = (mask: GrayImage) =>
  mask.data.filter((value) => value !== 0).length;

describe('the movers of a burst whose exposure changes', () => {
  it.each([0, 1])(
    'leaves a statue alone that every other photo shows darker, with photo %i as the reference',
    async (reference) => {
      for (const exposure of [0.85, 0.7]) {
        const shots = [1, exposure, 1, exposure].map((each) => ({
          things: [statue],
          exposure: each,
        }));
        const { masks, standing } = await judge(shots, reference);
        expect(markedIn(masks, STATUE)).toEqual([]);
        expect(markedIn(standing, STATUE)).toEqual([]);
      }
    },
  );

  it('takes no ground for a shadow because its photo is darker', async () => {
    const walker = (index: number): Thing => ({
      at: { x: 40 + index * 18, y: 30, width: 10, height: 30 },
      level: () => 20,
      score: 0.9,
    });
    const shots = [1, 1, 0.75, 1].map((exposure, index) => ({
      things: [walker(index)],
      exposure,
    }));
    const { masks, shadows } = await judge(shots);
    shots.forEach(({ things }, index) =>
      expect(markedIn(masks, things[0].at)).toContain(index),
    );
    expect(shadows.map(pixelsIn)).toEqual([0, 0, 0, 0]);
  });

  it('is not misled by a bus that fills a third of every other photo: only the bus moves', async () => {
    const bus: Thing = {
      at: { x: 60, y: 14, width: 50, height: 66 },
      level: () => 40,
      score: 0.8,
    };
    const shots = [[statue], [statue, bus], [statue], [statue, bus]].map(
      (things) => ({ things }),
    );
    const { masks, standing, shadows } = await judge(shots);
    expect(markedIn(masks, STATUE)).toEqual([]);
    expect(markedIn(standing, STATUE)).toEqual([]);
    expect(markedIn(masks, bus.at)).toEqual(expect.arrayContaining([1, 3]));
    expect(shadows.map(pixelsIn)).toEqual([0, 0, 0, 0]);
  });
});

describe('the movers of a burst, judged against the scene behind them', () => {
  it('finds a faint walker in both photos of a burst of two', async () => {
    const walkerAt = (x: number): Thing => ({
      at: { x, y: 30, width: 10, height: 30 },
      level: (scene) => scene - 25,
      score: 0.8,
    });
    const shots = [40, 90].map((x) => ({ things: [statue, walkerAt(x)] }));
    const { masks } = await judge(shots);
    expect(markedIn(masks, walkerAt(40).at)).toContain(0);
    expect(markedIn(masks, walkerAt(90).at)).toContain(1);
    expect(markedIn(masks, STATUE)).toEqual([]);
  });

  it('leaves a statue alone that one photo of twelve hides behind somebody the model missed', async () => {
    const passer: Thing = {
      at: { x: 6, y: 6, width: 30, height: 50 },
      level: () => 40,
    };
    const shots = Array.from({ length: 12 }, (_, index) => ({
      things:
        index === 11 ? [{ ...statue, score: undefined }, passer] : [statue],
    }));
    const { masks, standing } = await judge(shots);
    expect(markedIn(masks, STATUE)).toEqual([]);
    expect(markedIn(standing, STATUE)).toEqual([]);
  });

  it('leaves a statue alone at the edge that a quarter of the photos do not reach', async () => {
    const seen = { things: [statue] };
    const beyond = { things: [], from: STATUE.x + STATUE.width };
    const { masks, shadows } = await judge([seen, seen, seen, beyond]);
    expect(markedIn(masks, STATUE)).toEqual([]);
    expect(shadows.map(pixelsIn)).toEqual([0, 0, 0, 0]);
  });
});

describe('a mover only the reference shows, at an edge most photos do not reach', () => {
  it('is measured against the photos that show the ground there', async () => {
    const walker: Thing = {
      at: { x: 0, y: 30, width: 12, height: 30 },
      level: () => 220,
      score: 0.8,
    };
    const beyond = { things: [], from: 14 };
    const { masks } = await judge([
      { things: [walker] },
      { things: [] },
      { things: [] },
      beyond,
      beyond,
    ]);
    expect(markedIn(masks, walker.at)).toContain(0);
  });
});

describe('the trails of a burst whose exposure changes', () => {
  it('draws every photo as bright as the reference, wherever it is in the burst', async () => {
    const nobody = rectMask(SIZE.width, SIZE.height, {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    const standing = rectMask(SIZE.width, SIZE.height, {
      x: 40,
      y: 30,
      width: 30,
      height: 20,
    });
    const levels = [100, 120, 80];
    const decoded: number[] = [];
    const { trailAgain } = createMoversService(
      {
        decode: unused,
        decodeAt: async (file) => {
          const index = Number(await file.text());
          decoded.push(index);
          return solidImage(SIZE.width, SIZE.height, [
            levels[index],
            levels[index],
            levels[index],
          ]);
        },
        segmentMovers: unused,
      },
      () => {},
    );
    const { response } = await trailAgain({
      type: 'movers-trail',
      id: 2,
      items: levels.map((_, index) => ({
        file: new Blob([String(index)]),
        homography: identityHomography(),
      })),
      reference: 1,
      working: SIZE,
      masks: levels.map(() => nobody),
      standing: levels.map(() => standing),
      trail: { standingBlur: 0.02 },
    });
    if (response.type !== 'movers-trailed') throw new Error('wrong response');
    const { colour, coverage } = response.trail.sum;
    const pixel = 40 * SIZE.width + 55;
    expect(coverage[pixel]).toBeCloseTo(3);
    expect(colour[pixel * 3] / coverage[pixel]).toBeCloseTo(120, 0);
    // The reference is needed first and never decoded again.
    expect(decoded).toEqual([1, 0, 2]);
  });
});
