import { describe, expect, it, vi } from 'vitest';

import type { SegmentationOutputs } from '../../vision/effects/findInstances';
import { unionMask } from '../../vision/effects/instances';
import { DETECTION_UNSUPPORTED_MESSAGE } from '../../vision/pipeline/singleProtocol';
import type { Rect, RgbaImage } from '../../vision/types';
import {
  createInstanceSegmenter,
  type OpenModel,
  type SegmentationModel,
} from './instanceSegmenter';

const RESOLUTION = 4;
const SLOTS = 91;
const ASSETS = 'https://owner.github.io/ExposureBuddy/ml';

/** One query of class `slot` at `probability`, its mask inside everywhere. */
function oneInstance(slot: number, probability = 0.9): SegmentationOutputs {
  const labels = new Float32Array(SLOTS).fill(-20);
  labels[slot] = Math.log(probability / (1 - probability));
  return { labels, masks: Float32Array.from([1, 1, 1, 1]), maskSide: 2 };
}

const NOBODY = oneInstance(1, 0.01);
const RIGHT_HALF = { ...oneInstance(1), masks: Float32Array.of(-1, 1, -1, 1) };
/** On a region four pixels wide, all but its first column. */
const NARROWER = { ...oneInstance(1), masks: Float32Array.of(-1, 5, -1, 5) };

/** A model that answers pass number `n` with `answers(n)`, and records what it was given. */
function fakeModel(
  answers: (pass: number) => SegmentationOutputs,
  resolution = RESOLUTION,
) {
  const inputs: Float32Array[] = [];
  const model: SegmentationModel & { released: number } = {
    resolution,
    released: 0,
    run: async (input) => {
      inputs.push(input);
      return answers(inputs.length - 1);
    },
    release: async () => {
      model.released += 1;
    },
  };
  const opened: string[] = [];
  const open: OpenModel = async (assetBase, onProgress) => {
    opened.push(assetBase);
    onProgress(5, 10);
    onProgress(10, 10);
    return model;
  };
  return { model, inputs, opened, open };
}

const image = (width: number, height: number): RgbaImage => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(128),
});

const SUPPORTED = globalThis;

describe('segmentPeople', () => {
  it('reads the whole photo once when fast, marks the person, and reports the download and the one section', async () => {
    const { model, inputs, opened, open } = fakeModel(() => oneInstance(1));
    const progress: string[] = [];
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);

    const found = await segmentPeople(image(8, 4), {
      assetBase: ASSETS,
      detail: 'fast',
      onProgress: (stage, done, total) =>
        progress.push(`${stage} ${done}/${total}`),
    });
    const mask = unionMask(found);

    expect(opened).toEqual([ASSETS]);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveLength(3 * RESOLUTION * RESOLUTION);
    expect([found.width, found.height]).toEqual([8, 4]);
    expect(found.instances).toHaveLength(1);
    expect(mask.data.every((value) => value === 255)).toBe(true);
    expect(progress).toEqual([
      'model 5/10',
      'model 10/10',
      'detect 0/1',
      'detect 1/1',
    ]);
    expect(model.released).toBe(1);
  });

  it('also reads the tiles at the model resolution when thorough, each marking its own place', async () => {
    // 8 × 4 at a resolution of 4: the whole photo, then tiles at x = 0, 2 and 4.
    const { inputs, open } = fakeModel((pass) =>
      pass === 3 ? oneInstance(1) : NOBODY,
    );
    const progress: string[] = [];
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);

    const found = await segmentPeople(image(8, 4), {
      assetBase: ASSETS,
      detail: 'thorough',
      onProgress: (stage, done, total) =>
        stage === 'detect' && progress.push(`${done}/${total}`),
    });
    const mask = unionMask(found);

    expect(inputs).toHaveLength(4);
    expect(progress).toEqual(['0/4', '1/4', '2/4', '3/4', '4/4']);
    const row = Array.from(mask.data.subarray(0, 8));
    expect(row).toEqual([0, 0, 0, 0, 255, 255, 255, 255]);
  });

  it('keeps one instance per person: one seen whole and again in an overlapping tile merges, others stay apart, in reading order', async () => {
    // 8 × 4 at a resolution of 4: the whole photo, then tiles at x = 0, 2 and 4. The whole photo sees one person on the
    // right; the last tile sees the same one, and the first tile someone else on the left.
    const { open } = fakeModel(
      (pass) => [RIGHT_HALF, oneInstance(1), NOBODY, oneInstance(1)][pass],
    );
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
    const found = await segmentPeople(image(8, 4), {
      assetBase: ASSETS,
      detail: 'thorough',
      onProgress: () => {},
    });
    expect(found.instances.map((instance) => instance.bounds)).toEqual([
      { x: 0, y: 0, width: 4, height: 4 },
      { x: 4, y: 0, width: 4, height: 4 },
    ]);
  });

  it("hands the model the photo's own region, normalised", async () => {
    const { inputs, open } = fakeModel(() => NOBODY);
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
    await segmentPeople(image(4, 4), {
      assetBase: ASSETS,
      detail: 'fast',
      onProgress: () => {},
    });
    expect(inputs[0][0]).toBeCloseTo((128 / 255 - 0.485) / 0.229, 5);
  });

  it('takes only people, and, at any size, those the model is more than 30 % sure of', async () => {
    const cases: [SegmentationOutputs, boolean][] = [
      [oneInstance(1, 0.31), true],
      [oneInstance(1, 0.29), false],
      [oneInstance(3), false],
    ];
    for (const [answer, found] of cases) {
      const { open } = fakeModel(() => answer);
      const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
      const people = await segmentPeople(image(2, 2), {
        assetBase: ASSETS,
        detail: 'fast',
        onProgress: () => {},
      });
      expect(people.instances).toHaveLength(found ? 1 : 0);
    }
  });

  it("takes a person who covers under 512 of the model's 384² input pixels from 25 %, and a larger one from 30 % only", async () => {
    // One of 32 × 32 mask cells, stretched 1:1 onto a 32 × 32 photo: a thousandth of the region read.
    const speck = (probability: number): SegmentationOutputs => {
      const masks = new Float32Array(32 * 32).fill(-1);
      masks[10 * 32 + 10] = 1;
      return { ...oneInstance(1, probability), masks, maskSide: 32 };
    };
    const cases: [SegmentationOutputs, boolean][] = [
      [speck(0.26), true],
      [speck(0.24), false],
      [
        {
          ...oneInstance(1, 0.26),
          masks: new Float32Array(32 * 32).fill(1),
          maskSide: 32,
        },
        false,
      ],
    ];
    for (const [answer, found] of cases) {
      const { open } = fakeModel(() => answer);
      const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
      const people = await segmentPeople(image(32, 32), {
        assetBase: ASSETS,
        detail: 'fast',
        onProgress: () => {},
      });
      expect(people.instances).toHaveLength(found ? 1 : 0);
    }
  });

  it("takes a person who covers 4096 or more of the model's 384² input pixels of a tile from 40 % only, and of the whole photo from 30 %", async () => {
    // On a tile of 12 × 12 pixels, 4 of them are the same share as 4096 of 384².
    const onCells = (cells: number, probability: number) => ({
      ...oneInstance(1, probability),
      masks: new Float32Array(144).fill(-1).fill(1, 0, cells),
      maskSide: 12,
    });
    const wholePhoto = 0;
    const firstTile = 1;
    const cases: [number, SegmentationOutputs, boolean][] = [
      [firstTile, onCells(4, 0.39), false],
      [firstTile, onCells(4, 0.41), true],
      [firstTile, onCells(3, 0.39), true],
      [wholePhoto, onCells(144, 0.31), true],
    ];
    for (const [pass, answer, found] of cases) {
      const { open } = fakeModel((at) => (at === pass ? answer : NOBODY), 12);
      const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
      const people = await segmentPeople(image(24, 12), {
        assetBase: ASSETS,
        detail: 'thorough',
        onProgress: () => {},
      });
      expect(people.instances).toHaveLength(found ? 1 : 0);
    }
  });

  it("takes a person's outline from the tile alone where the whole photo showed about the same", async () => {
    const { open } = fakeModel(
      (pass) => [RIGHT_HALF, NOBODY, NOBODY, NARROWER][pass],
    );
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
    const found = await segmentPeople(image(8, 4), {
      assetBase: ASSETS,
      detail: 'thorough',
      onProgress: () => {},
    });
    expect(found.instances.map((instance) => instance.bounds)).toEqual([
      { x: 5, y: 0, width: 3, height: 4 },
    ]);
  });

  it('says the browser cannot run it, before anything is downloaded, without WebAssembly SIMD', async () => {
    const open = vi.fn<OpenModel>();
    const { segmentPeople } = createInstanceSegmenter(open, {});
    await expect(
      segmentPeople(image(2, 2), {
        assetBase: ASSETS,
        detail: 'fast',
        onProgress: () => {},
      }),
    ).rejects.toThrow(DETECTION_UNSUPPORTED_MESSAGE);
    expect(open).not.toHaveBeenCalled();
  });

  it('frees the model when a pass fails, and passes the failure on', async () => {
    const { model, open } = fakeModel(() => {
      throw new Error('out of memory');
    });
    const { segmentPeople } = createInstanceSegmenter(open, SUPPORTED);
    await expect(
      segmentPeople(image(2, 2), {
        assetBase: ASSETS,
        detail: 'fast',
        onProgress: () => {},
      }),
    ).rejects.toThrow('out of memory');
    expect(model.released).toBe(1);
  });
});

describe('segmentMovers', () => {
  const MOVER_SLOTS = [1, 2, 3, 4, 5, 6, 7, 9, 16, 17, 18, 19, 20, 21];

  it('opens the model once for every photo, and counts the photos done', async () => {
    const { model, opened, open } = fakeModel(() => oneInstance(3));
    const frames: number[] = [];
    const { segmentMovers } = createInstanceSegmenter(open, SUPPORTED);

    const found = await segmentMovers([image(2, 2), image(3, 2)], {
      assetBase: ASSETS,
      detail: 'fast',
      onFrame: (done) => frames.push(done),
    });

    expect(opened).toEqual([ASSETS]);
    expect(frames).toEqual([1, 2]);
    expect(found.map((photo) => [photo.width, photo.height])).toEqual([
      [2, 2],
      [3, 2],
    ]);
    expect(
      found.every((photo) =>
        unionMask(photo).data.every((value) => value === 255),
      ),
    ).toBe(true);
    expect(found[0].instances[0].score).toBeCloseTo(0.9, 6);
    expect(model.released).toBe(1);
  });

  it('takes people, vehicles and animals, but no truck and nothing else', async () => {
    for (const slot of [...MOVER_SLOTS, 8, 10, 62]) {
      const { open } = fakeModel(() => oneInstance(slot));
      const { segmentMovers } = createInstanceSegmenter(open, SUPPORTED);
      const [found] = await segmentMovers([image(2, 2)], {
        assetBase: ASSETS,
        detail: 'fast',
        onFrame: () => {},
      });
      expect(unionMask(found).data[0], `class slot ${slot}`).toBe(
        MOVER_SLOTS.includes(slot) ? 255 : 0,
      );
    }
  });

  it('reads the tiles too when thorough, and keeps what is more than 10 % certain, with its score, for the motion to judge', async () => {
    const { inputs, open } = fakeModel(() => oneInstance(18, 0.11));
    const { segmentMovers } = createInstanceSegmenter(open, SUPPORTED);
    const [found] = await segmentMovers([image(8, 4)], {
      assetBase: ASSETS,
      detail: 'thorough',
      onFrame: () => {},
    });
    expect(inputs).toHaveLength(4);
    expect(found.instances).toHaveLength(1);
    expect(found.instances[0].score).toBeCloseTo(0.11, 6);
  });

  it('keeps what only a tile shows from the same 10 %, and unites its outline with that of the whole photo', async () => {
    const passes: [SegmentationOutputs[], Rect][] = [
      [
        [NOBODY, NOBODY, NOBODY, oneInstance(18, 0.11)],
        { x: 4, y: 0, width: 4, height: 4 },
      ],
      [
        [RIGHT_HALF, NOBODY, NOBODY, NARROWER],
        { x: 4, y: 0, width: 4, height: 4 },
      ],
    ];
    for (const [answers, bounds] of passes) {
      const { open } = fakeModel((pass) => answers[pass]);
      const { segmentMovers } = createInstanceSegmenter(open, SUPPORTED);
      const [found] = await segmentMovers([image(8, 4)], {
        assetBase: ASSETS,
        detail: 'thorough',
        onFrame: () => {},
      });
      expect(found.instances.map((instance) => instance.bounds)).toEqual([
        bounds,
      ]);
    }
  });

  it('leaves out what is 10 % certain or less', async () => {
    const { open } = fakeModel(() => oneInstance(18, 0.09));
    const { segmentMovers } = createInstanceSegmenter(open, SUPPORTED);
    const [found] = await segmentMovers([image(8, 4)], {
      assetBase: ASSETS,
      detail: 'fast',
      onFrame: () => {},
    });
    expect(found.instances).toEqual([]);
  });

  it('says the browser cannot run it without WebAssembly SIMD', async () => {
    const { segmentMovers } = createInstanceSegmenter(vi.fn<OpenModel>(), {});
    await expect(
      segmentMovers([image(2, 2)], {
        assetBase: ASSETS,
        detail: 'fast',
        onFrame: () => {},
      }),
    ).rejects.toThrow(DETECTION_UNSUPPORTED_MESSAGE);
  });
});
