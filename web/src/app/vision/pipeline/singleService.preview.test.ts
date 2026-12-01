import { describe, expect, it, vi } from 'vitest';

import {
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import { prepareScene } from '../effects/render';
import { resizeGray, resizeRgba } from '../image/resize';
import type { GrayImage, RgbaImage } from '../types';
import type { SingleWorkerResponse } from './singleProtocol';
import { createSingleService, type SingleSteps } from './singleService';
import { createStage, renderStage } from './singleStage';

vi.mock('../effects/render', async (importOriginal) => {
  const original = await importOriginal<typeof import('../effects/render')>();
  return { ...original, prepareScene: vi.fn(original.prepareScene) };
});

const PERSON = { x: 40, y: 10, width: 12, height: 24 };
const photo = withRect(solidImage(120, 60, [90, 90, 90]), PERSON, [250, 0, 0]);
const mask = rectMask(120, 60, PERSON);
const PARAMS = { effect: 'liquid', strength: 0.6, angle: 0, grow: 0 } as const;

const steps: SingleSteps = {
  decode: async () => photo,
  decodeAt: async () => photo,
  segmentPeople: async () => mask,
  segmentMovers: async () => [],
};

const PREPARE = {
  type: 'single-prepare',
  id: 1,
  file: new Blob(['photo']),
  longEdge: 120,
  detectionLongEdge: 120,
  assetBase: 'https://example.test/ml',
  detail: 'fast',
} as const;

function answer<Type extends SingleWorkerResponse['type']>(
  response: SingleWorkerResponse,
  type: Type,
): Extract<SingleWorkerResponse, { type: Type }> {
  if (response.type !== type) throw new Error(`not ${type}`);
  return response as Extract<SingleWorkerResponse, { type: Type }>;
}

describe('createSingleService previews', () => {
  it('hands out copies of the photo and its mask at the long edge asked for, and moves them out', async () => {
    const service = createSingleService(steps, () => {});
    await service(PREPARE);
    const { response, transfer } = await service({
      type: 'single-downscale',
      id: 2,
      longEdge: 60,
    });
    const downscaled = answer(response, 'single-downscaled');
    expect(downscaled.id).toBe(2);
    expect(downscaled.image).toEqual(
      resizeRgba(photo, { width: 60, height: 30 }),
    );
    expect(downscaled.mask).toEqual(
      resizeGray(mask, { width: 60, height: 30 }),
    );
    expect(transfer).toEqual([
      downscaled.image.data.buffer,
      downscaled.mask.data.buffer,
    ]);
    // The output photo stays: it still renders at its own size.
    const rendered = answer(
      (await service({ type: 'single-render', id: 3, params: PARAMS }))
        .response,
      'single-rendered',
    );
    expect([rendered.image.width, rendered.image.height]).toEqual([120, 60]);
  });

  it('refuses to downscale before a photo is prepared', async () => {
    const service = createSingleService(steps, () => {});
    await expect(
      service({ type: 'single-downscale', id: 1, longEdge: 60 }),
    ).rejects.toThrow('No photo with people has been prepared.');
  });

  it('renders from an adopted copy exactly what a stage of it renders, without preparing anything', async () => {
    const small: RgbaImage = resizeRgba(photo, { width: 60, height: 30 });
    const smallMask: GrayImage = resizeGray(mask, { width: 60, height: 30 });
    const progress: SingleWorkerResponse[] = [];
    const service = createSingleService(
      {
        ...steps,
        decode: () => Promise.reject(new Error('nothing is decoded')),
      },
      (message) => progress.push(message),
    );
    expect(
      (
        await service({
          type: 'single-adopt',
          id: 4,
          image: small,
          mask: smallMask,
        })
      ).response,
    ).toEqual({ type: 'single-adopted', id: 4 });
    const params = { ...PARAMS, grow: 1 };
    const rendered = answer(
      (await service({ type: 'single-render', id: 5, params })).response,
      'single-rendered',
    );
    const stage = createStage(small, smallMask, 1);
    if (!stage) throw new Error('the copy should have a person');
    expect(rendered.image).toEqual(renderStage(stage, params));
    expect(progress).toEqual([]);
  });

  it('keeps three outlines of an adopted copy, but one of the output photo', async () => {
    const service = createSingleService(steps, () => {});
    const builds = () => vi.mocked(prepareScene).mock.calls.length;
    const render = async (grow: number) =>
      answer(
        (
          await service({
            type: 'single-render',
            id: 2,
            params: { ...PARAMS, grow },
          })
        ).response,
        'single-rendered',
      ).image;
    const outlines = [0.5, 1, 0, 0.5, 1];
    let before = builds();
    await service({ type: 'single-adopt', id: 1, image: photo, mask });
    for (const grow of outlines) await render(grow);
    expect(builds() - before).toBe(3);
    before = builds();
    await service(PREPARE);
    for (const grow of outlines) await render(grow);
    expect(builds() - before).toBe(6);
  });

  it('refuses a copy with nobody on it', async () => {
    const service = createSingleService(steps, () => {});
    await expect(
      service({
        type: 'single-adopt',
        id: 1,
        image: photo,
        mask: rectMask(120, 60, { x: 0, y: 0, width: 0, height: 0 }),
      }),
    ).rejects.toThrow('The copy for the preview shows nobody.');
  });
});
