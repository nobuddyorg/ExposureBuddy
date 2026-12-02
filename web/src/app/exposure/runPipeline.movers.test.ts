import { describe, expect, it, vi } from 'vitest';

import { emptySmearSum } from '../vision/effects/smear';
import {
  defaultCompositeParams,
  trailCompositeParams,
} from '../vision/stack/compositeParams';
import {
  transferablesOf,
  type WorkerMessage,
} from '../vision/pipeline/protocol';
import type { MoversSearch } from '../vision/pipeline/singleProtocol';
import { PipelineError } from './failure';
import {
  createFakeFactory,
  fakeSearch,
  rgba,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { runPipeline, type PipelineProgress } from './runPipeline';

const WORKING = { width: 8, height: 6 };
const HOMOGRAPHY = Float64Array.from([1, 0, 0.5, 0, 1, 0, 0, 0, 1]);
const FEATURES = {
  width: 8,
  height: 6,
  keypoints: [],
  descriptors: new Uint32Array(0),
};
const TRAIL = { standingBlur: 0.02 };
const MOVERS = {
  assetBase: 'https://example.test/ml',
  detail: 'fast',
  finders: 1,
  trail: TRAIL,
} as const;

const align: FakeHandler = async (request) => {
  const { id } = request;
  if (request.type === 'decode-reference') {
    const image = rgba(WORKING.width, WORKING.height, 9);
    return {
      response: {
        type: 'reference-decoded',
        id,
        image,
        source: { width: 80, height: 60 },
        alignWorkers: 1,
        stripRows: WORKING.height,
        passes: 1,
        features: FEATURES,
        sharpness: 0.4,
      },
      transfer: [image.data.buffer],
    };
  }
  if (request.type === 'set-reference')
    return { response: { type: 'reference-set', id }, transfer: [] };
  const image = rgba(WORKING.width, WORKING.height, 1);
  return {
    response: {
      type: 'aligned',
      id,
      frame: { image, coverage: new Uint8Array(48).fill(1) },
      homography: HOMOGRAPHY,
      matches: 120,
      inliers: 90,
      sharpness: 0.4,
    },
    transfer: [image.data.buffer],
  };
};

const stack: FakeHandler = (request) => {
  const { id } = request;
  if (request.type === 'crop')
    return {
      response: {
        type: 'cropped',
        id,
        ...WORKING,
        rect: { x: 1, y: 1, width: 6, height: 4 },
        frameCount: 3,
      },
      transfer: [],
    };
  if (request.type === 'stack-rows')
    return { response: { type: 'stacked', id, unseen: 0 }, transfer: [] };
  return { response: { type: 'added', id }, transfer: [] };
};

/** A single-photo worker that searches every photo it is given and answers a mask per item. */
const single: FakeHandler = (request, post) => {
  if (request.type === 'movers-search') return fakeSearch(request, post);
  const items = request.items as unknown[];
  const mask = () => ({
    width: 2,
    height: 2,
    data: new Uint8Array(4).fill(255),
  });
  return {
    response: {
      type: 'movers-masked',
      id: request.id,
      masks: items.map(mask),
      standing: items.map(mask),
      shadows: items.map(mask),
    } as WorkerMessage,
    transfer: [],
  };
};

const files = ['a', 'b', 'c'].map((name) =>
  Object.assign(new Blob([name]), { name }),
);

function start(
  options: Record<string, unknown>,
  handler: FakeHandler = single,
) {
  const workers = createFakeFactory(align, stack, handler);
  const progress: PipelineProgress[] = [];
  const result = runPipeline({
    files,
    reference: 1,
    names: files.map((each) => each.name),
    options: { quality: 'low', poolSize: 1, ...options },
    onProgress: (update) => progress.push(update),
    workers,
  });
  return { workers, progress, result };
}

describe('runPipeline with movers', () => {
  it('searches the reference and every aligned frame, then asks the same worker for their masks with every transform', async () => {
    const { workers, result } = start({ movers: MOVERS });
    await result;
    expect(workers.singles).toHaveLength(1);
    const [search, masks] = workers.singles[0].sent;
    expect(search).toMatchObject({
      type: 'movers-search',
      files: [files[1], files[0], files[2]],
      working: WORKING,
      assetBase: MOVERS.assetBase,
      detail: 'fast',
    });
    expect(masks).toMatchObject({ type: 'movers-masks', working: WORKING });
    const items = masks.items as { file: Blob; homography: Float64Array }[];
    expect(items.map((item) => item.file)).toEqual([
      files[1],
      files[0],
      files[2],
    ]);
    expect([...items[0].homography]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect([...items[1].homography]).toEqual([...HOMOGRAPHY]);
  });

  it('hands the worker what its search found, moved rather than copied', async () => {
    const { workers, result } = start({ movers: MOVERS });
    await result;
    const [, masks] = workers.singles[0].sent;
    const { searched } = masks as unknown as { searched: MoversSearch };
    expect(searched.found.map((photo) => photo.instances[0].data[0])).toEqual(
      [...'bac'].map((letter) => letter.charCodeAt(0)),
    );
    expect(searched.images).toHaveLength(3);
    expect(workers.singles[0].transfers[1]).toEqual(transferablesOf(searched));
  });

  it('gives every mask to the stack worker under its frame, before the crop', async () => {
    const { workers, result } = start({ movers: MOVERS });
    await result;
    const sent = workers.stacks[0].sent;
    const masks = sent.filter((request) => request.type === 'add-mask');
    expect(masks.map((request) => request.index)).toEqual(['reference', 0, 2]);
    expect(
      sent.findIndex((request) => request.type === 'crop'),
    ).toBeGreaterThan(
      sent.findLastIndex((request) => request.type === 'add-mask'),
    );
  });

  it('copies every mask to the stack worker, so they can stay for the next run', async () => {
    const { workers, result } = start({ movers: MOVERS });
    await result;
    const stack = workers.stacks[0];
    const masks = stack.sent.flatMap((request, position) =>
      request.type === 'add-mask' ? [position] : [],
    );
    expect(masks).toHaveLength(3);
    for (const position of masks) expect(stack.transfers[position]).toEqual([]);
  });

  it('reports the photos searched as the movers stage', async () => {
    const { progress, result } = start({ movers: MOVERS });
    await result;
    const stages = progress.filter((update) => update.stage === 'movers');
    expect(stages.map((update) => [update.done, update.total])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('lets the single-photo worker go once it is done', async () => {
    const { workers, result } = start({ movers: MOVERS });
    await result;
    expect(workers.singles[0].terminations).toBeGreaterThan(0);
  });

  it('starts no single-photo worker when movers are not asked for', async () => {
    const { workers, result } = start({});
    await result;
    expect(workers.singles).toHaveLength(0);
    expect(
      workers.stacks[0].sent.some((request) => request.type === 'add-mask'),
    ).toBe(false);
  });

  it('lets the single-photo worker go when the run is cancelled while it searches', async () => {
    const controller = new AbortController();
    const stalled: FakeHandler = () => new Promise<void>(() => {});
    const workers = createFakeFactory(align, stack, stalled);
    const result = runPipeline({
      files,
      reference: 1,
      names: files.map((each) => each.name),
      options: { quality: 'low', poolSize: 1, movers: MOVERS },
      onProgress: () => {},
      workers,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(workers.singles).toHaveLength(1));
    await vi.waitFor(() => expect(workers.singles[0].sent).toHaveLength(1));
    controller.abort();
    await expect(result).rejects.toSatisfy(
      (error) =>
        error instanceof PipelineError && error.failure.kind === 'cancelled',
    );
    expect(workers.singles[0].terminations).toBeGreaterThan(0);
  });

  it('stops waiting for the stack worker when the run is cancelled while it takes the masks', async () => {
    const controller = new AbortController();
    const holdsMasks: FakeHandler = (request, post) =>
      request.type === 'add-mask'
        ? new Promise<void>(() => {})
        : stack(request, post);
    const workers = createFakeFactory(align, holdsMasks, single);
    const result = runPipeline({
      files,
      reference: 1,
      names: files.map((each) => each.name),
      options: { quality: 'low', poolSize: 1, movers: MOVERS },
      onProgress: () => {},
      workers,
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(
        workers.stacks[0].sent.some((request) => request.type === 'add-mask'),
      ).toBe(true),
    );
    controller.abort();
    await expect(result).rejects.toSatisfy(
      (error) =>
        error instanceof PipelineError && error.failure.kind === 'cancelled',
    );
  });

  it('fails with the cause when the browser cannot run the detection', async () => {
    const { result } = start({ movers: MOVERS }, () => {
      throw new Error(
        'This browser has no WebAssembly with SIMD inside a Web Worker, which the people detection needs.',
      );
    });
    await expect(result).rejects.toSatisfy(
      (error) =>
        error instanceof PipelineError &&
        error.failure.kind === 'detection_unsupported',
    );
  });

  describe('with two workers searching', () => {
    const TWO = { ...MOVERS, finders: 2 };

    it('searches a run of neighbouring photos on each of them at once', async () => {
      const { workers, result } = start({ movers: TWO });
      await result;
      expect(workers.singles).toHaveLength(2);
      expect(workers.singles[0].sent[0].files).toEqual([files[1], files[0]]);
      expect(workers.singles[1].sent[0].files).toEqual([files[2]]);
      expect(workers.singles[1].sent).toHaveLength(1);
    });

    it('asks the first alone for the masks, with every search in the order of the photos', async () => {
      const { workers, result } = start({ movers: TWO });
      await result;
      const [, masks] = workers.singles[0].sent;
      const { searched } = masks as unknown as { searched: MoversSearch };
      expect(searched.found.map((photo) => photo.instances[0].data[0])).toEqual(
        [...'bac'].map((letter) => letter.charCodeAt(0)),
      );
      expect(searched.images).toHaveLength(3);
    });

    it('counts the photos searched on all of them together', async () => {
      const { progress, result } = start({ movers: TWO });
      await result;
      const stages = progress.filter((update) => update.stage === 'movers');
      expect(stages.map((update) => [update.done, update.total])).toEqual([
        [0, 3],
        [1, 3],
        [2, 3],
        [3, 3],
      ]);
    });

    it('lets the second go once its share is searched, before the masks are drawn', async () => {
      let helperGoneFirst = false;
      const watching: FakeHandler = (request, post) => {
        if (request.type === 'movers-masks')
          helperGoneFirst = workers.singles[1].terminated;
        return single(request, post);
      };
      const workers = createFakeFactory(align, stack, watching);
      await runPipeline({
        files,
        reference: 1,
        names: files.map((each) => each.name),
        options: { quality: 'low', poolSize: 1, movers: TWO },
        onProgress: () => {},
        workers,
      });
      expect(helperGoneFirst).toBe(true);
      expect(workers.singles[0].terminated).toBe(true);
    });

    it('lets both go when the run is cancelled while they search', async () => {
      const controller = new AbortController();
      const stalled: FakeHandler = () => new Promise<void>(() => {});
      const workers = createFakeFactory(align, stack, stalled);
      const result = runPipeline({
        files,
        reference: 1,
        names: files.map((each) => each.name),
        options: { quality: 'low', poolSize: 1, movers: TWO },
        onProgress: () => {},
        workers,
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(workers.singles).toHaveLength(2));
      controller.abort();
      await expect(result).rejects.toBeInstanceOf(PipelineError);
      expect(workers.singles.map((port) => port.terminated)).toEqual([
        true,
        true,
      ]);
    });
  });

  describe('with the trails', () => {
    const trailSum = emptySmearSum({ width: 8, height: 6 });
    const withTrail: FakeHandler = (request, post) => {
      const served = single(request, post) as {
        response: WorkerMessage;
        transfer: ArrayBuffer[];
      };
      if (request.type === 'movers-search') return served;
      return {
        response: {
          ...served.response,
          trail: { sum: trailSum, frames: 3 },
        } as WorkerMessage,
        transfer: [],
      };
    };

    it('reports the photos smeared as a trails stage of its own, after the movers stage', async () => {
      const smearing: FakeHandler = (request, post) => {
        const served = withTrail(request, post);
        if (request.type === 'movers-search') return served;
        post({
          type: 'movers-progress',
          id: request.id,
          phase: 'trail',
          done: 1,
          total: 2,
        } as WorkerMessage);
        return served;
      };
      const { progress, result } = start({ movers: MOVERS }, smearing);
      await result;
      const steps = progress
        .filter((update) => ['movers', 'trails'].includes(update.stage))
        .map((update) => `${update.stage}:${update.done}/${update.total}`);
      expect(steps).toEqual([
        'movers:0/3',
        'movers:1/3',
        'movers:2/3',
        'movers:3/3',
        'trails:1/2',
      ]);
    });

    it('passes the trail settings to the single-photo worker', async () => {
      const { workers, result } = start({ movers: MOVERS }, withTrail);
      await result;
      expect(workers.singles[0].sent[1]).toMatchObject({
        type: 'movers-masks',
        trail: TRAIL,
      });
    });

    it('hands the smeared movers to the stack after the last strip', async () => {
      const { workers, result } = start({ movers: MOVERS }, withTrail);
      await result;
      const sent = workers.stacks[0].sent;
      const set = sent.findIndex((request) => request.type === 'set-trail');
      expect(set).toBeGreaterThan(
        sent.findLastIndex((request) => request.type === 'stack-rows'),
      );
      expect(sent[set]).toMatchObject({ sum: trailSum, frames: 3 });
    });

    it('moves the smeared movers to the stack instead of copying them', async () => {
      const { workers, result } = start({ movers: MOVERS }, withTrail);
      await result;
      const stack = workers.stacks[0];
      const set = stack.sent.findIndex(
        (request) => request.type === 'set-trail',
      );
      expect(stack.transfers[set]).toEqual(transferablesOf(trailSum));
      expect(stack.transfers[set].length).toBeGreaterThan(0);
    });

    it('renders the first picture after the trails arrive, with the trails as they are', async () => {
      const { workers, result } = start({ movers: MOVERS }, withTrail);
      const exposure = await result;
      const sent = workers.stacks[0].sent;
      expect(sent.map((request) => request.type).slice(-2)).toEqual([
        'set-trail',
        'render',
      ]);
      const defaults = defaultCompositeParams({
        frameCount: exposure.alignedCount,
        longEdge: Math.max(exposure.width, exposure.height),
      });
      expect(exposure.opening.params).toEqual(trailCompositeParams(defaults));
      expect(sent.at(-1)).toMatchObject({ params: exposure.opening.params });
    });

    it('tells the result its movers are drawn as trails, and only then', async () => {
      const trailed = start({ movers: MOVERS }, withTrail);
      expect((await trailed.result).trailedMovers).toBe(true);
      expect((await start({ movers: MOVERS }).result).trailedMovers).toBe(
        false,
      );
      expect((await start({}).result).trailedMovers).toBe(false);
    });
  });

  describe('removing them', () => {
    const REMOVE = { ...MOVERS, trail: undefined };
    const gray = (...values: number[]) => ({
      width: 2,
      height: 2,
      data: Uint8Array.from(values),
    });
    // Each photo's movers in its first pixel and their shadow in its third.
    const removing: FakeHandler = (request, post) => {
      if (request.type === 'movers-search') return fakeSearch(request, post);
      const items = request.items as unknown[];
      return {
        response: {
          type: 'movers-masked',
          id: request.id,
          masks: items.map(() => gray(255, 0, 0, 0)),
          standing: items.map(() => gray(0, 0, 0, 0)),
          shadows: items.map(() => gray(0, 0, 255, 0)),
        } as WorkerMessage,
        transfer: [],
      };
    };
    // Six of the crop's 24 pixels never seen, counted after the last strip.
    const countingStack: FakeHandler = (request, post) =>
      request.type === 'stack-rows'
        ? {
            response: { type: 'stacked', id: request.id, unseen: 6 },
            transfer: [],
          }
        : stack(request, post);
    const run = (movers: object | undefined, single: FakeHandler) => {
      const workers = createFakeFactory(align, countingStack, single);
      const result = runPipeline({
        files,
        reference: 1,
        names: files.map((each) => each.name),
        options: { quality: 'low', poolSize: 1, movers: movers as never },
        onProgress: () => {},
        workers,
      });
      return { workers, result };
    };

    it('asks for no trails and leaves the movers and their shadows out of the background', async () => {
      const { workers, result } = run(REMOVE, removing);
      await result;
      expect(workers.singles[0].sent[1]).not.toHaveProperty('trail');
      const masks = workers.stacks[0].sent.filter(
        (request) => request.type === 'add-mask',
      );
      expect(
        masks.map((request) => [
          ...(request.mask as { data: Uint8Array }).data,
        ]),
      ).toEqual([0, 1, 2].map(() => [255, 0, 255, 0]));
    });

    it('leaves the shadows in the background of the blur', async () => {
      const { workers, result } = run(MOVERS, removing);
      await result;
      const masks = workers.stacks[0].sent.filter(
        (request) => request.type === 'add-mask',
      );
      expect(
        masks.map((request) => [
          ...(request.mask as { data: Uint8Array }).data,
        ]),
      ).toEqual([0, 1, 2].map(() => [255, 0, 0, 0]));
    });

    it('opens on the background alone, and says how much of it no photo showed', async () => {
      const { workers, result } = run(REMOVE, removing);
      const exposure = await result;
      const defaults = defaultCompositeParams({
        frameCount: exposure.alignedCount,
        longEdge: Math.max(exposure.width, exposure.height),
      });
      expect(exposure.opening.params).toEqual({
        ...defaults,
        ghostStrength: 0,
        glow: 0,
      });
      expect(workers.stacks[0].sent.at(-1)).toMatchObject({
        type: 'render',
        params: exposure.opening.params,
      });
      expect(exposure.trailedMovers).toBe(false);
      expect(exposure.unseenShare).toBe(0.25);
    });

    it('opens the classic look with the defaults', async () => {
      const { result } = run(undefined, removing);
      const exposure = await result;
      expect(exposure.opening.params).toEqual(
        defaultCompositeParams({
          frameCount: exposure.alignedCount,
          longEdge: Math.max(exposure.width, exposure.height),
        }),
      );
    });
  });
});
