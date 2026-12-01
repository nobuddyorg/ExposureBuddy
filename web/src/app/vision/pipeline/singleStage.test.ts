import { describe, expect, it, vi } from 'vitest';

import {
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import { dilateMask } from '../effects/mask';
import { growRadius, prepareScene, renderScene } from '../effects/render';
import { resizeGray, resizeRgba } from '../image/resize';
import {
  createStage,
  downscaled,
  renderStage,
  sceneAt,
  type Stage,
} from './singleStage';

vi.mock('../effects/render', async (importOriginal) => {
  const original = await importOriginal<typeof import('../effects/render')>();
  return { ...original, prepareScene: vi.fn(original.prepareScene) };
});

const PERSON = { x: 40, y: 10, width: 12, height: 24 };
const photo = withRect(solidImage(120, 60, [90, 90, 90]), PERSON, [250, 0, 0]);
const mask = rectMask(120, 60, PERSON);
const PARAMS = { effect: 'smear', strength: 0.7, angle: 20, grow: 0 } as const;

function stageOf(capacity: number): Stage {
  const stage = createStage(photo, mask, capacity);
  if (!stage) throw new Error('the photo should have a person');
  return stage;
}

const builds = () => vi.mocked(prepareScene).mock.calls.length;

describe('createStage', () => {
  it('builds the scene at the outline the result opens with, and keeps the photo, the mask and the capacity', () => {
    const stage = stageOf(2);
    expect(stage.image).toBe(photo);
    expect(stage.mask).toBe(mask);
    expect(stage.capacity).toBe(2);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([0]);
    expect(stage.scenes[0].scene).toEqual(prepareScene(photo, mask));
  });

  it('is null for a mask with nobody on it', () => {
    expect(
      createStage(
        photo,
        rectMask(120, 60, { x: 0, y: 0, width: 0, height: 0 }),
        1,
      ),
    ).toBeNull();
  });
});

describe('sceneAt', () => {
  it('answers the scene it keeps without building it again', () => {
    const stage = stageOf(1);
    const before = builds();
    expect(sceneAt(stage, 0)).toBe(stage.scenes[0].scene);
    expect(builds()).toBe(before);
  });

  it('builds a wider outline from the grown mask', () => {
    const stage = stageOf(1);
    expect(sceneAt(stage, 1)).toEqual(
      prepareScene(photo, dilateMask(mask, growRadius(1, photo))),
    );
  });

  it('keeps as many outlines as its capacity, letting the one asked for least lately go', () => {
    const stage = stageOf(2);
    const opening = sceneAt(stage, 0);
    const wide = sceneAt(stage, 1);
    // Back to the opening outline: kept, and now the newest.
    expect(sceneAt(stage, 0)).toBe(opening);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([1, 0]);
    const before = builds();
    sceneAt(stage, 0.5);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([0, 0.5]);
    expect(builds()).toBe(before + 1);
    expect(sceneAt(stage, 0)).toBe(opening);
    // The wide one went first and is built anew.
    const again = sceneAt(stage, 1);
    expect(again).not.toBe(wide);
    expect(again).toEqual(wide);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([0, 1]);
  });

  it('keeps only the newest with a capacity of one', () => {
    const stage = stageOf(1);
    sceneAt(stage, 1);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([1]);
  });

  it('keeps the newest scene it has when a grown mask yields none', () => {
    const stage = stageOf(2);
    const opening = sceneAt(stage, 0);
    vi.mocked(prepareScene).mockReturnValueOnce(null);
    expect(sceneAt(stage, 1)).toBe(opening);
  });
});

describe('renderStage', () => {
  it('renders exactly what the kernels render at the outline asked for', () => {
    const stage = stageOf(1);
    const grown = prepareScene(photo, dilateMask(mask, growRadius(1, photo)));
    if (!grown) throw new Error('the grown scene should have a person');
    expect(renderStage(stage, { ...PARAMS, grow: 1 }).data).toEqual(
      renderScene(grown, { ...PARAMS, grow: 1 }).data,
    );
  });
});

describe('downscaled', () => {
  it('is the photo and the mask area-averaged to the long edge asked for, as copies', () => {
    const stage = stageOf(1);
    const { image, mask: small } = downscaled(stage, 30);
    expect([image.width, image.height]).toEqual([30, 15]);
    expect(image).toEqual(resizeRgba(photo, { width: 30, height: 15 }));
    expect(small).toEqual(resizeGray(mask, { width: 30, height: 15 }));
    expect(image.data.buffer).not.toBe(photo.data.buffer);
  });

  it('copies at the same size when asked for no smaller', () => {
    const { image, mask: copy } = downscaled(stageOf(1), 500);
    expect(image).toEqual(photo);
    expect(image.data).not.toBe(photo.data);
    expect(copy).toEqual(mask);
    expect(copy.data).not.toBe(mask.data);
  });
});
