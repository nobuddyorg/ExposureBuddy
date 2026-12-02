import { describe, expect, it, vi } from 'vitest';

import {
  foundIn,
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import type { FoundInstances } from '../effects/instanceMask';
import { resizeMask } from '../effects/mask';
import { dilateMask } from '../effects/dilateMask';
import {
  NO_EDIT,
  PAINTED_IN,
  toggleInstance,
  UNPAINTED,
} from '../effects/peopleEdit';
import { growRadius, prepareScene, renderScene } from '../effects/render';
import { resizeRgba } from '../image/resize';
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
const STATUE = { x: 90, y: 20, width: 10, height: 30 };
const photo = withRect(
  withRect(solidImage(120, 60, [90, 90, 90]), PERSON, [250, 0, 0]),
  STATUE,
  [0, 0, 250],
);
const mask = rectMask(120, 60, PERSON);
const PARAMS = {
  effect: 'smear',
  strength: 0.7,
  angle: 20,
  grow: 0,
  people: NO_EDIT,
} as const;

// Found at half the photo's size: the person first, the statue second, each cut to its bounds.
const twoFound: FoundInstances = {
  width: 60,
  height: 30,
  instances: [
    {
      score: 0.9,
      bounds: { x: 20, y: 5, width: 6, height: 12 },
      data: new Uint8Array(72).fill(255),
    },
    {
      score: 0.9,
      bounds: { x: 45, y: 10, width: 5, height: 15 },
      data: new Uint8Array(75).fill(255),
    },
  ],
};

const stageOf = (capacity: number): Stage =>
  createStage(photo, foundIn(mask), capacity);

const builds = () => vi.mocked(prepareScene).mock.calls.length;

describe('createStage', () => {
  it('builds the scene at the outline the result opens with, and keeps the photo, what was found and the capacity', () => {
    const found = foundIn(mask);
    const stage = createStage(photo, found, 2);
    expect(stage.image).toBe(photo);
    expect(stage.found).toBe(found);
    expect(stage.mask).toEqual(mask);
    expect(stage.edit).toBe(NO_EDIT);
    expect(stage.capacity).toBe(2);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([0]);
    expect(stage.scenes[0].scene).toEqual(prepareScene(photo, mask));
  });

  it('stretches what was found at a smaller size onto the photo', () => {
    const stage = createStage(photo, twoFound, 1);
    const both = rectMask(60, 30, { x: 20, y: 5, width: 6, height: 12 });
    both.data.set(
      rectMask(60, 30, { x: 45, y: 10, width: 5, height: 15 }).data.map(
        (value, at) => Math.max(value, both.data[at]),
      ),
    );
    expect(stage.mask).toEqual(resizeMask(both, photo));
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

  it('leaves an instance left out as photographed, and renders it again once it is back', () => {
    const stage = createStage(photo, twoFound, 2);
    const both = renderStage(stage, PARAMS);
    const withoutStatue = toggleInstance(NO_EDIT, 1);
    const personOnly = renderStage(stage, { ...PARAMS, people: withoutStatue });
    expect(stage.edit).toBe(withoutStatue);
    expect(stage.scenes.map((kept) => kept.grow)).toEqual([0]);
    const personScene = prepareScene(
      photo,
      resizeMask(
        rectMask(60, 30, { x: 20, y: 5, width: 6, height: 12 }),
        photo,
      ),
    );
    if (!personScene) throw new Error('the person should be there');
    expect(personOnly).toEqual(renderScene(personScene, PARAMS));
    expect(personOnly).not.toEqual(both);
    expect(renderStage(stage, PARAMS)).toEqual(both);
  });

  it('builds nothing again for an edit that gives the same mask', () => {
    const stage = createStage(photo, twoFound, 2);
    renderStage(stage, { ...PARAMS, people: toggleInstance(NO_EDIT, 1) });
    const before = builds();
    renderStage(stage, {
      ...PARAMS,
      people: toggleInstance(toggleInstance(NO_EDIT, 1), 1),
    });
    renderStage(stage, PARAMS);
    expect(builds()).toBe(before + 1);
  });

  it('renders the photo as photographed, as a copy, once everyone is left out', () => {
    const stage = createStage(photo, twoFound, 1);
    const edit = toggleInstance(toggleInstance(NO_EDIT, 0), 1);
    const nobody = renderStage(stage, { ...PARAMS, people: edit });
    expect(nobody).toEqual(photo);
    expect(nobody.data).not.toBe(photo.data);
  });

  it('adds what the brush painted in, at the size the people were found at', () => {
    const stage = stageOf(1);
    // A 2 × 1 grid: the right half of the photo painted in, the left half left to the model.
    const painted = {
      width: 2,
      height: 1,
      data: Uint8Array.of(UNPAINTED, PAINTED_IN),
    };
    const rendered = renderStage(stage, {
      ...PARAMS,
      people: { excluded: [], painted },
    });
    const expected = rectMask(120, 60, { x: 60, y: 0, width: 60, height: 60 });
    mask.data.forEach((value, at) => {
      expected.data[at] = Math.max(expected.data[at], value);
    });
    expect(stage.mask).toEqual(expected);
    const scene = prepareScene(photo, expected);
    if (!scene) throw new Error('the painted area should be under the effect');
    expect(rendered).toEqual(renderScene(scene, PARAMS));
  });
});

describe('downscaled', () => {
  it('is the photo area-averaged to the long edge asked for, as a copy', () => {
    const stage = stageOf(1);
    const image = downscaled(stage, 30);
    expect([image.width, image.height]).toEqual([30, 15]);
    expect(image).toEqual(resizeRgba(photo, { width: 30, height: 15 }));
    expect(image.data.buffer).not.toBe(photo.data.buffer);
  });

  it('copies at the same size when asked for no smaller', () => {
    const image = downscaled(stageOf(1), 500);
    expect(image).toEqual(photo);
    expect(image.data).not.toBe(photo.data);
  });
});
