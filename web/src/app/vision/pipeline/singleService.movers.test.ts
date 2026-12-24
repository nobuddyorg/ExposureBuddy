import { describe, expect, it } from 'vitest';

import {
  foundIn,
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import type { DetectionDetail } from '../effects/detectionDetail';
import type { FoundInstances } from '../effects/instanceMask';
import { containsPoint } from '../containsPoint';
import type { Homography, Rect, RgbaImage, Size } from '../types';
import { ALIGNMENT_LONG_EDGE } from './budget';
import type {
  SingleWorkerRequest,
  SingleWorkerResponse,
} from './singleProtocol';
import { MOVER_MARGIN_SHARE } from './singleMovers';
import { createSingleService, type SingleSteps } from './singleService';
import type { TrailSettings } from './trail';

const PERSON: Rect = { x: 10, y: 10, width: 30, height: 20 };

/**
 * A street with a level of its own per column, 100 × 50, and a person in check trousers who sways: every pixel of `PERSON` is
 * `sway` levels lighter in one photo and darker in the other. The camera moved 10 px on for the second, which `ITEMS` undoes.
 */
function swaying(file: Blob, sway: number): RgbaImage {
  const second = file === SECOND;
  const image = solidImage(100, 50, [0, 0, 0]);
  for (let pixel = 0; pixel < 100 * 50; pixel += 1) {
    const x = (pixel % 100) + (second ? 10 : 0);
    const y = Math.floor(pixel / 100);
    const check = ((x + y) % 2 === 0) === second ? sway : -sway;
    const level = 60 + x + (containsPoint(PERSON, { x, y }) ? check : 0);
    image.data.set([level, level, level], pixel * 4);
  }
  return image;
}

const translation = (dx: number, dy: number): Homography =>
  Float64Array.from([1, 0, dx, 0, 1, dy, 0, 0, 1]);

const FIRST = new Blob(['first']);
const SECOND = new Blob(['second']);

const ITEMS = [
  { file: FIRST, homography: translation(0, 0) },
  { file: SECOND, homography: translation(10, 0) },
];

type SingleServiceUnderTest = ReturnType<typeof createSingleService>;

/** The search over both photos, then the masks from what it found, as the coordinator asks for them of one worker. */
async function findMovers(
  service: SingleServiceUnderTest,
  overrides: { readonly working?: Size; readonly trail?: TrailSettings } = {},
) {
  const working = overrides.working ?? { width: 1000, height: 500 };
  const { response } = await service({
    type: 'movers-search',
    id: 3,
    files: ITEMS.map((item) => item.file),
    working,
    assetBase: 'https://example.test/ml',
    detail: 'fast',
  });
  if (response.type !== 'movers-searched') throw new Error('wrong response');
  const { images, found } = response;
  return service({
    type: 'movers-masks',
    id: 4,
    items: ITEMS,
    reference: 0,
    working,
    searched: { images, found },
    ...(overrides.trail && { trail: overrides.trail }),
  });
}

/** Steps for a request that must not reach the model. */
const unusedSteps: SingleSteps = {
  decode: () => Promise.reject(new Error('unused')),
  decodeAt: () => Promise.reject(new Error('unused')),
  segmentPeople: () => Promise.reject(new Error('unused')),
  segmentMovers: () => Promise.reject(new Error('unused')),
};

function setup(decoded: RgbaImage, found: FoundInstances[]) {
  const progress: SingleWorkerResponse[] = [];
  const seen: {
    longEdge: number;
    file: Blob;
    detail?: DetectionDetail;
    assetBase?: string;
    images?: number;
  }[] = [];
  const steps: SingleSteps = {
    decode: async (file, longEdge) => {
      seen.push({ longEdge, file });
      return decoded;
    },
    decodeAt: async (file, size) => {
      seen.push({ longEdge: -size.width, file });
      return decoded;
    },
    segmentPeople: async () =>
      foundIn(rectMask(1, 1, { x: 0, y: 0, width: 1, height: 1 })),
    segmentMovers: async (images, { assetBase, detail, onFrame }) => {
      seen.push({
        longEdge: 0,
        file: FIRST,
        assetBase,
        detail,
        images: images.length,
      });
      images.forEach((_, index) => onFrame(index + 1));
      return found;
    },
  };
  return {
    service: createSingleService(steps, (m) => progress.push(m)),
    progress,
    seen,
  };
}

describe('createSingleService, movers', () => {
  const decoded = solidImage(100, 50, [10, 10, 10]);
  const masks = [
    rectMask(100, 50, { x: 10, y: 5, width: 4, height: 4 }),
    rectMask(100, 50, { x: 10, y: 5, width: 4, height: 4 }),
  ];
  const found = masks.map(foundIn);

  it('decodes every photo to the alignment size and searches them all with one model load', async () => {
    const { service, seen } = setup(decoded, found);
    await findMovers(service);
    expect(seen.filter((call) => call.images === undefined)).toEqual([
      { longEdge: ALIGNMENT_LONG_EDGE, file: FIRST },
      { longEdge: ALIGNMENT_LONG_EDGE, file: SECOND },
    ]);
    expect(seen.at(-1)).toMatchObject({
      assetBase: 'https://example.test/ml',
      detail: 'fast',
      images: 2,
    });
  });

  it('decodes no larger than the working size when that is smaller than the alignment size', async () => {
    const { service, seen } = setup(decoded, found);
    await findMovers(service, { working: { width: 300, height: 200 } });
    expect(seen[0].longEdge).toBe(300);
  });

  it('lays each mask over the reference through its own transform, scaled to the mask size', async () => {
    const { service } = setup(decoded, found);
    const { response } = await findMovers(service);
    if (response.type !== 'movers-masked') throw new Error('wrong response');
    const [first, second] = response.masks;
    // The decoded photo is a tenth of the working width, so a shift of 10 working pixels is 1 pixel here.
    expect(first.data[5 * 100 + 10]).toBe(255);
    // A margin of one pixel on a 100 px photo: the shifted mask starts at x = 11, so x = 10 is its margin and x = 9 is clear.
    expect(second.data[5 * 100 + 9]).toBe(0);
    expect(second.data[5 * 100 + 10]).toBe(255);
    expect(second.data[5 * 100 + 11]).toBe(255);
    expect(response.id).toBe(4);
  });

  it('grows every mask by a share of the long edge, at least one pixel', async () => {
    const wide = solidImage(200, 100, [10, 10, 10]);
    const other = solidImage(200, 100, [240, 10, 10]);
    const point = rectMask(200, 100, { x: 100, y: 50, width: 1, height: 1 });
    // Frames that differ, so that the grown area is judged to move.
    const imageOf = (file: Blob) => (file === FIRST ? wide : other);
    const steps: SingleSteps = {
      decode: async (file) => imageOf(file),
      decodeAt: async (file) => imageOf(file),
      segmentPeople: async () => foundIn(point),
      segmentMovers: async (images) => images.map(() => foundIn(point)),
    };
    const { response } = await findMovers(
      createSingleService(steps, () => {}),
      { working: { width: 200, height: 100 } },
    );
    if (response.type !== 'movers-masked') throw new Error('wrong response');
    const radius = Math.max(1, Math.round(MOVER_MARGIN_SHARE * 200));
    expect(radius).toBe(2);
    const row = response.masks[0].data.subarray(50 * 200, 51 * 200);
    expect(row[100 - radius]).toBe(255);
    expect(row[100 - radius - 1]).toBe(0);
    expect(row[100 + radius]).toBe(255);
    expect(row[100 + radius + 1]).toBe(0);
  });

  it('reports the photos searched so far, tagged with the request id', async () => {
    const { service, progress } = setup(decoded, found);
    await findMovers(service);
    expect(progress).toEqual([
      { type: 'movers-progress', id: 3, phase: 'search', done: 0, total: 2 },
      { type: 'movers-progress', id: 3, phase: 'search', done: 1, total: 2 },
      { type: 'movers-progress', id: 3, phase: 'search', done: 2, total: 2 },
    ]);
  });

  it('answers a search with every photo as searched and what the model found there, moved out of the worker', async () => {
    const { service } = setup(decoded, found);
    const { response, transfer } = await service({
      type: 'movers-search',
      id: 3,
      files: [FIRST],
      working: { width: 1000, height: 500 },
      assetBase: 'https://example.test/ml',
      detail: 'fast',
    });
    expect(response).toEqual({
      type: 'movers-searched',
      id: 3,
      images: [decoded],
      found,
    });
    expect(transfer).toEqual([
      decoded.data.buffer,
      found[0].instances[0].data.buffer,
      found[1].instances[0].data.buffer,
    ]);
  });

  it('searches nothing again when asked for the masks: it takes what the search answered', async () => {
    const { service, seen } = setup(decoded, found);
    await service({
      type: 'movers-masks',
      id: 4,
      items: ITEMS,
      reference: 0,
      working: { width: 1000, height: 500 },
      searched: { images: [decoded, decoded], found },
    });
    expect(seen).toEqual([]);
  });

  it('moves the masks and the standing areas out of the worker instead of copying them', async () => {
    const { service } = setup(decoded, found);
    const { transfer, response } = await findMovers(service);
    if (response.type !== 'movers-masked') throw new Error('wrong response');
    expect(transfer).toHaveLength(6);
    expect(transfer).toContain(response.masks[0].data.buffer);
    expect(transfer).toContain(response.standing[1].data.buffer);
    expect(transfer).toContain(response.shadows[1].data.buffer);
  });

  it('answers with one standing area per photo, at the size of its mask', async () => {
    const { service } = setup(decoded, found);
    const { response } = await findMovers(service);
    if (response.type !== 'movers-masked') throw new Error('wrong response');
    expect(response.standing).toHaveLength(2);
    expect(response.standing[0]).toMatchObject({ width: 100, height: 50 });
  });

  it('finds each mover’s shadow beside its grown mask, in its own frame only, as far as the reach', async () => {
    const lit = solidImage(200, 100, [150, 150, 150]);
    const walker = { x: 40, y: 40, width: 10, height: 20 };
    // Dark beside the walker's feet, from x = 50 to 79; the walker's mask grows by 2 px to x = 51.
    const shadowed = withRect(
      withRect(lit, walker, [240, 10, 10]),
      { x: 50, y: 55, width: 30, height: 5 },
      [60, 60, 60],
    );
    const imageOf = (file: Blob) => (file === FIRST ? shadowed : lit);
    const steps: SingleSteps = {
      decode: async (file) => imageOf(file),
      decodeAt: async (file) => imageOf(file),
      segmentPeople: async () => foundIn(rectMask(1, 1, walker)),
      segmentMovers: async () => [
        foundIn(rectMask(200, 100, walker)),
        foundIn(rectMask(200, 100, { x: 0, y: 0, width: 0, height: 0 })),
      ],
    };
    const { response } = await findMovers(
      createSingleService(steps, () => {}),
      { working: { width: 200, height: 100 } },
    );
    if (response.type !== 'movers-masked') throw new Error('wrong response');
    const marked = (row: Uint8Array) =>
      [...row.entries()].filter(([, value]) => value === 255).map(([x]) => x);
    // Twelve steps, 6 % of the 200 px long edge, from the grown mask's edge at x = 51.
    const row = (y: number) =>
      marked(response.shadows[0].data.subarray(y * 200, (y + 1) * 200));
    expect(row(57)).toEqual(Array.from({ length: 12 }, (_, step) => 52 + step));
    expect(row(54)).toEqual([]);
    expect(marked(response.shadows[1].data)).toEqual([]);
    expect(response.masks[0].data[57 * 200 + 52]).toBe(0);
  });

  describe('with the trails asked for', () => {
    const working = { width: 100, height: 50 };
    const trail = { standingBlur: 0 };

    it('answers with the smeared movers of the chosen frames at the working size', async () => {
      const { service } = setup(decoded, found);
      const { response } = await findMovers(service, { working, trail });
      if (response.type !== 'movers-masked') throw new Error('wrong response');
      expect(response.trail).toMatchObject({
        frames: 2,
        sum: { width: 100, height: 50 },
      });
      expect(response.trail?.sum.coverage).toHaveLength(100 * 50);
    });

    it('decodes each chosen frame at exactly the working size', async () => {
      const { service, seen } = setup(decoded, found);
      await findMovers(service, { working, trail });
      const exact = seen.filter((call) => call.longEdge === -100);
      expect(exact.map((call) => call.file)).toEqual([FIRST, SECOND]);
    });

    it('counts the smeared frames as a phase of their own, after the searched ones', async () => {
      const { service, progress } = setup(decoded, found);
      await findMovers(service, { working, trail });
      expect(
        progress.map((m) =>
          m.type === 'movers-progress' ? [m.phase, m.done, m.total] : [],
        ),
      ).toEqual([
        ['search', 0, 2],
        ['search', 1, 2],
        ['search', 2, 2],
        ['trail', 0, 2],
        ['trail', 1, 2],
        ['trail', 2, 2],
      ]);
    });

    it('blurs people who stand about, when asked to, and never a statue that does not change at all', async () => {
      const still = [PERSON, { ...PERSON, x: 0 }].map((at) =>
        rectMask(100, 50, at),
      );
      const covered = async (sway: number, standingBlur: number) => {
        const imageOf = (file: Blob) => swaying(file, sway);
        const steps: SingleSteps = {
          decode: async (file) => imageOf(file),
          decodeAt: async (file) => imageOf(file),
          segmentPeople: async () => foundIn(still[0]),
          segmentMovers: async () => still.map(foundIn),
        };
        const { response } = await findMovers(
          createSingleService(steps, () => {}),
          { working, trail: { standingBlur } },
        );
        if (response.type !== 'movers-masked')
          throw new Error('wrong response');
        return response.trail?.sum.coverage.some((value) => value > 0);
      };
      // A statue: both frames agree. A person who sways a little: the frames differ by 34 levels, a deviation of 17.
      expect(await covered(0, 0.05)).toBe(false);
      expect(await covered(17, 0)).toBe(false);
      expect(await covered(17, 0.05)).toBe(true);
    });

    it('moves the sums out of the worker with the masks', async () => {
      const { service } = setup(decoded, found);
      const { transfer, response } = await findMovers(service, {
        working,
        trail,
      });
      if (response.type !== 'movers-masked') throw new Error('wrong response');
      expect(transfer).toContain(response.trail?.sum.colour.buffer);
      expect(transfer).toContain(response.trail?.sum.coverage.buffer);
      expect(transfer).toHaveLength(8);
    });

    it('answers without a trail when none was asked for', async () => {
      const { service } = setup(decoded, found);
      const { response } = await findMovers(service, { working });
      if (response.type !== 'movers-masked') throw new Error('wrong response');
      expect('trail' in response).toBe(false);
    });
  });

  describe('drawing the trails again from masks found before', () => {
    const working = { width: 100, height: 50 };
    const again = (standingBlur: number) =>
      ({
        type: 'movers-trail',
        id: 7,
        items: ITEMS,
        reference: 0,
        working,
        masks,
        standing: masks,
        trail: { standingBlur },
      }) as const satisfies SingleWorkerRequest;

    it('searches nothing and decodes only the chosen frames, at the working size', async () => {
      const { service, seen } = setup(decoded, found);
      await service(again(0));
      expect(seen.map((call) => [call.longEdge, call.file])).toEqual([
        [-100, FIRST],
        [-100, SECOND],
      ]);
    });

    it('exposes each smeared frame like the reference, as the stack holds it', async () => {
      const service = createSingleService(
        {
          ...unusedSteps,
          decodeAt: async (file) =>
            solidImage(
              100,
              50,
              file === FIRST ? [120, 120, 120] : [100, 104, 109],
            ),
        },
        () => undefined,
      );
      const nobody = rectMask(100, 50, { x: 0, y: 0, width: 0, height: 0 });
      const standing = rectMask(100, 50, {
        x: 40,
        y: 10,
        width: 20,
        height: 20,
      });
      const { response } = await service({
        ...again(0.02),
        masks: [nobody, nobody],
        standing: [nobody, standing],
      });
      if (response.type !== 'movers-trailed') throw new Error('wrong response');
      const { colour, coverage } = response.trail.sum;
      const pixel = 20 * 100 + 50;
      expect(coverage[pixel]).toBeCloseTo(1);
      expect(
        Array.from(colour.subarray(pixel * 3, pixel * 3 + 3), Math.round),
      ).toEqual([120, 120, 120]);
    });

    it('answers with the trail the search would have drawn, moved out of the worker', async () => {
      const { service } = setup(decoded, found);
      const searched = await findMovers(service, {
        working,
        trail: { standingBlur: 0 },
      });
      const { response, transfer } = await service(again(0));
      if (
        response.type !== 'movers-trailed' ||
        searched.response.type !== 'movers-masked'
      )
        throw new Error('wrong response');
      expect(response.id).toBe(7);
      expect(response.trail).toEqual(searched.response.trail);
      expect(transfer).toEqual([
        response.trail.sum.colour.buffer,
        response.trail.sum.coverage.buffer,
      ]);
    });

    it('blurs the standing areas it was given as the settings now say', async () => {
      const nobody = rectMask(100, 50, { x: 0, y: 0, width: 0, height: 0 });
      const standing = rectMask(100, 50, {
        x: 10,
        y: 10,
        width: 20,
        height: 10,
      });
      const covered = async (standingBlur: number) => {
        const { service } = setup(decoded, found);
        const { response } = await service({
          ...again(standingBlur),
          masks: [nobody, nobody],
          standing: [standing, standing],
        });
        if (response.type !== 'movers-trailed')
          throw new Error('wrong response');
        return response.trail.sum.coverage.some((value) => value > 0);
      };
      expect(await covered(0)).toBe(false);
      expect(await covered(0.05)).toBe(true);
    });

    it('counts the smeared frames as the trail phase, tagged with the request id', async () => {
      const { service, progress } = setup(decoded, found);
      await service(again(0));
      expect(progress).toEqual([
        { type: 'movers-progress', id: 7, phase: 'trail', done: 0, total: 2 },
        { type: 'movers-progress', id: 7, phase: 'trail', done: 1, total: 2 },
        { type: 'movers-progress', id: 7, phase: 'trail', done: 2, total: 2 },
      ]);
    });
  });

  describe('what does not change between the frames', () => {
    const BIG = { x: 10, y: 10, width: 30, height: 20 };
    const big = rectMask(100, 50, BIG);
    const still = solidImage(100, 50, [100, 100, 100]);
    const run = async (imageOf: (file: Blob) => RgbaImage, score = 0.9) => {
      const steps: SingleSteps = {
        decode: async (file) => imageOf(file),
        decodeAt: async (file) => imageOf(file),
        segmentPeople: async () => foundIn(big),
        segmentMovers: async (images) =>
          images.map(() => {
            const [instance] = foundIn(big).instances;
            return { ...foundIn(big), instances: [{ ...instance, score }] };
          }),
      };
      const { response } = await findMovers(
        createSingleService(steps, () => {}),
        { working: { width: 100, height: 50 } },
      );
      if (response.type !== 'movers-masked') throw new Error('wrong response');
      return response.masks;
    };

    it('is dropped from every mask: a statue is no mover', async () => {
      const masks = await run(() => still);
      expect(
        masks.every((mask) => mask.data.every((value) => value === 0)),
      ).toBe(true);
    });

    it('is judged on the frames laid over the reference: a statue the camera moved past is no mover', async () => {
      // A texture that repeats nowhere, and the second photo shifted by the 10 px its transform undoes.
      const textured = (shift: number) => {
        const image = solidImage(100, 50, [0, 0, 0]);
        for (let pixel = 0; pixel < 100 * 50; pixel += 1) {
          const level = (((pixel % 100) + shift) * 37) % 256;
          image.data.set([level, level, level], pixel * 4);
        }
        return image;
      };
      const masks = await run((file) => textured(file === FIRST ? 0 : 10));
      expect(
        masks.every((mask) => mask.data.every((value) => value === 0)),
      ).toBe(true);
    });

    it('stays where the frames do change there', async () => {
      const changing = (file: Blob) =>
        file === FIRST ? still : withRect(still, BIG, [220, 40, 40]);
      const masks = await run(changing);
      expect(masks[0].data[20 * 100 + 25]).toBe(255);
    });

    it('keeps a detection the model is unsure of only where its frame moves', async () => {
      const changing = (file: Blob) =>
        file === FIRST ? still : withRect(still, BIG, [220, 40, 40]);
      const moved = await run(changing, 0.2);
      expect(moved[0].data[20 * 100 + 25]).toBe(255);
      const unmoved = await run(() => still, 0.2);
      expect(
        unmoved.every((mask) => mask.data.every((value) => value === 0)),
      ).toBe(true);
    });
  });
});
