import { describe, expect, it } from 'vitest';

import { NO_EDIT } from '../effects/peopleEdit';

import {
  foundIn,
  pixelOf,
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import type { GrayImage, RgbaImage } from '../types';
import { createSingleService } from './singleService';

const FILE = new Blob(['photo']);
const GREY = [90, 90, 90] as const;
const RED = [250, 0, 0] as const;
// The same scene twice: as detection sees it, and at three times that for the output.
const SMALL_PERSON = { x: 20, y: 10, width: 10, height: 20 };
const small = withRect(solidImage(60, 40, [...GREY]), SMALL_PERSON, [...RED]);
const large = withRect(
  solidImage(180, 120, [...GREY]),
  { x: 60, y: 30, width: 30, height: 60 },
  [...RED],
);

function setup(mask: GrayImage) {
  const decoded: number[] = [];
  const segmented: RgbaImage[] = [];
  const service = createSingleService(
    {
      decode: async (_file, longEdge) => {
        decoded.push(longEdge);
        return longEdge === 60 ? small : large;
      },
      segmentPeople: async (image) => {
        segmented.push(image);
        return foundIn(mask);
      },
      decodeAt: async () => small,
      segmentMovers: async () => [],
    },
    () => {},
  );
  return { service, decoded, segmented };
}

const prepare = {
  type: 'single-prepare',
  id: 1,
  file: FILE,
  longEdge: 180,
  detectionLongEdge: 60,
  assetBase: 'https://example.test/ml',
  detail: 'fast',
} as const;

describe('createSingleService, an output larger than detection', () => {
  it('looks for people at the detection size, then decodes the photo again at the output size', async () => {
    const { service, decoded, segmented } = setup(
      rectMask(60, 40, SMALL_PERSON),
    );
    const { response } = await service(prepare);
    expect(decoded).toEqual([60, 180]);
    expect(segmented).toEqual([small]);
    expect(response).toEqual({
      type: 'single-prepared',
      id: 1,
      width: 180,
      height: 120,
      found: true,
      people: foundIn(rectMask(60, 40, SMALL_PERSON)),
    });
  });

  it('renders the effect and the original at the output size, the people where the stretched mask puts them', async () => {
    const { service } = setup(rectMask(60, 40, SMALL_PERSON));
    await service(prepare);
    const params = {
      effect: 'motion',
      strength: 0,
      angle: 0,
      grow: 0,
      people: NO_EDIT,
    } as const;
    const effect = await service({ type: 'single-render', id: 2, params });
    const original = await service({ type: 'single-render-original', id: 3 });
    for (const { response } of [effect, original]) {
      if (response.type !== 'single-rendered') throw new Error('not rendered');
      expect(response.image).toMatchObject({ width: 180, height: 120 });
      // At no strength the people stay where they stood, and the corner is the untouched scene.
      expect(pixelOf(response.image, 75, 60)).toEqual([...RED, 255]);
      expect(pixelOf(response.image, 2, 2)).toEqual([...GREY, 255]);
    }
  });

  it('decodes nothing more when nobody is found, and answers with the size it looked at', async () => {
    const { service, decoded } = setup(
      rectMask(60, 40, { x: 0, y: 0, width: 0, height: 0 }),
    );
    const { response } = await service(prepare);
    expect(decoded).toEqual([60]);
    expect(response).toMatchObject({ found: false, width: 60, height: 40 });
  });

  it('decodes once when detection runs at the output size', async () => {
    const { service, decoded, segmented } = setup(
      rectMask(60, 40, SMALL_PERSON),
    );
    const { response } = await service({
      ...prepare,
      longEdge: 60,
      detectionLongEdge: 60,
    });
    expect(decoded).toEqual([60]);
    expect(segmented).toEqual([small]);
    expect(response).toMatchObject({ width: 60, height: 40, found: true });
  });
});
