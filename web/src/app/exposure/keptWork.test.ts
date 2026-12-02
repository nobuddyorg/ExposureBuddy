import { describe, expect, it } from 'vitest';

import type { WorkingSizing } from '../vision/pipeline/protocol';
import {
  fitsKept,
  KEPT_MOVERS_SHARE,
  moversBytes,
  reusableFor,
  reusedSteps,
  type KeptAlignment,
  type KeptMovers,
  type KeptWork,
  type RunKey,
} from './keptWork';

const files = ['a', 'b', 'c'].map((name) => new Blob([name]));
const SIZING: WorkingSizing = {
  frameCount: 3,
  budgetBytes: 1000,
  maxLongEdge: 1024,
  requestedWorkers: 2,
};
const mask = (bytes: number) => ({
  width: bytes,
  height: 1,
  data: new Uint8Array(bytes),
});

const ALIGNMENT: KeptAlignment = {
  files,
  reference: 1,
  sizing: SIZING,
  frames: [],
  placements: new Map(),
};
const MOVERS: KeptMovers = {
  detail: 'fast',
  moving: [mask(2)],
  standing: [mask(2)],
  shadows: [mask(2)],
};
const WORK: KeptWork = { alignment: ALIGNMENT, movers: MOVERS };
const RUN: RunKey = { files, reference: 1, sizing: SIZING, detail: 'fast' };

describe('reusableFor', () => {
  it('takes over the alignment and the movers for the same photos, reference, sizing and detail', () => {
    const reusable = reusableFor(WORK, { ...RUN, files: [...files] });
    expect(reusable.alignment).toBe(ALIGNMENT);
    expect(reusable.movers).toBe(MOVERS);
  });

  it('has nothing to take over when nothing was kept', () => {
    expect(reusableFor({}, RUN)).toEqual({});
  });

  it('keeps the alignment but searches again for another detail, or when the run looks for no movers', () => {
    expect(reusableFor(WORK, { ...RUN, detail: 'thorough' })).toEqual({
      alignment: ALIGNMENT,
    });
    expect(reusableFor(WORK, { ...RUN, detail: undefined })).toEqual({
      alignment: ALIGNMENT,
    });
    expect(reusableFor({ alignment: ALIGNMENT }, RUN)).toEqual({
      alignment: ALIGNMENT,
    });
  });

  it.each<[string, Partial<RunKey>]>([
    ['another reference', { reference: 0 }],
    [
      'another photo in its place',
      { files: [files[0], new Blob(['b']), files[2]] },
    ],
    ['a photo more', { files: [...files, new Blob(['d'])] }],
    ['a photo fewer', { files: files.slice(0, 2) }],
    ['the photos in another order', { files: [files[1], files[0], files[2]] }],
    ['another frame count', { sizing: { ...SIZING, frameCount: 4 } }],
    ['another budget', { sizing: { ...SIZING, budgetBytes: 2000 } }],
    ['another output size', { sizing: { ...SIZING, maxLongEdge: 1600 } }],
    ['another pool', { sizing: { ...SIZING, requestedWorkers: 3 } }],
  ])('voids everything for %s', (_, change) => {
    expect(reusableFor(WORK, { ...RUN, ...change })).toEqual({});
  });
});

describe('reusedSteps', () => {
  it('lists what is taken over in the order the pipeline takes the steps', () => {
    expect(reusedSteps(WORK)).toEqual(['aligning', 'movers']);
    expect(reusedSteps({ alignment: ALIGNMENT })).toEqual(['aligning']);
    expect(reusedSteps({})).toEqual([]);
  });
});

describe('moversBytes', () => {
  it('adds up the bytes of every mask of the three kinds', () => {
    expect(
      moversBytes({
        moving: [mask(3), mask(4)],
        standing: [mask(5)],
        shadows: [mask(6)],
      }),
    ).toBe(18);
    expect(moversBytes({ moving: [], standing: [], shadows: [] })).toBe(0);
  });
});

describe('fitsKept', () => {
  it('keeps masks up to their share of the budget, and no byte more', () => {
    expect(KEPT_MOVERS_SHARE).toBe(0.25);
    expect(fitsKept(250, 1000)).toBe(true);
    expect(fitsKept(251, 1000)).toBe(false);
  });
});
