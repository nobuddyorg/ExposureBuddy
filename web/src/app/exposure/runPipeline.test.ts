import { describe, expect, it, vi } from 'vitest';

import { SHARP_KERNEL, SOFT_KERNEL } from '../vision/warp/warp';
import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import type {
  Served,
  WorkerMessage,
  WorkingSizing,
} from '../vision/pipeline/protocol';
import { NO_OVERLAP_MESSAGE } from '../vision/pipeline/protocol';
import { defaultCompositeParams } from '../vision/stack/compositeParams';
import { PipelineError } from './failure';
import {
  createFakeFactory,
  rgba,
  type FakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { middleIndex } from './pickedPhotos';
import {
  countAligned,
  runPipeline,
  type PipelineInput,
  type PipelineProgress,
} from './runPipeline';
import { GHOSTS_EVERYWHERE } from '../vision/stack/ghostMask';

const WORKING = { width: 8, height: 6 };
const HOMOGRAPHY = Float64Array.from([1, 0, 0.5, 0, 1, 0, 0, 0, 1]);
// Sharpness of a crisp frame and of one blurred well below the burst's median.
const CRISP = 0.4;
const SOFT = 0.1;
const MESH = {
  columns: 1,
  rows: 1,
  dx: Float32Array.of(0.5),
  dy: Float32Array.of(0),
};
// The share of the reference's squares a frame finds again: `astray` finds far fewer than the rest of the burst.
const AGREEING = 0.6;
const ASTRAY = 0.3;
const FEATURES = {
  width: 8,
  height: 6,
  keypoints: [],
  descriptors: new Uint32Array(0),
};

/** An align worker that reads the file's text as its verdict: 'skip', 'bad', 'crash', 'blur' for aligned but soft, 'astray' for aligned but off, or anything else for aligned. */
function alignHandler(): FakeHandler {
  return async (request) => {
    const { id } = request;
    if (request.type === 'decode-reference') {
      const verdict = await (request.file as Blob).text();
      if (verdict === 'bad')
        return { response: { type: 'unreadable', id }, transfer: [] };
      const image = rgba(WORKING.width, WORKING.height, 9);
      return {
        response: {
          type: 'reference-decoded',
          id,
          image,
          source: { width: 80, height: 60 },
          // The fake has memory to spare: every worker the device could run fits, in one pass.
          alignWorkers: (request.sizing as WorkingSizing).requestedWorkers,
          stripRows: WORKING.height,
          passes: 1,
          features: FEATURES,
          sharpness: verdict === 'blur' ? SOFT : CRISP,
        },
        transfer: [image.data.buffer],
      };
    }
    if (request.type === 'set-reference')
      return { response: { type: 'reference-set', id }, transfer: [] };
    const verdict = await (request.file as Blob).text();
    if (verdict === 'bad')
      return { response: { type: 'unreadable', id }, transfer: [] };
    if (verdict === 'skip')
      return {
        response: { type: 'skipped', id, matches: 30, inliers: 4 },
        transfer: [],
      };
    if (verdict === 'crash') throw new Error('kernel exploded');
    if (request.type === 'warp-rows') {
      if (verdict === 'gone')
        return { response: { type: 'unreadable', id }, transfer: [] };
      const strip = rgba(WORKING.width, WORKING.height, 2);
      return {
        response: { type: 'warped-rows', id, frame: { image: strip } },
        transfer: [strip.data.buffer],
      };
    }
    const image = rgba(WORKING.width, WORKING.height, 1);
    return {
      response: {
        type: 'aligned',
        id,
        frame: { image, coverage: new Uint8Array(48).fill(1) },
        homography: HOMOGRAPHY,
        mesh: MESH,
        matches: 120,
        inliers: 90,
        sharpness: verdict === 'blur' ? SOFT : CRISP,
        agreement: verdict === 'astray' ? ASTRAY : AGREEING,
        kernel: verdict === 'noisy' ? SOFT_KERNEL : SHARP_KERNEL,
      },
      transfer: [image.data.buffer],
    };
  };
}

/** An align worker whose reference decode plans strips of `stripRows` rows. */
function stripAlignHandler(stripRows: number): FakeHandler {
  const align = alignHandler();
  return async (request, post) => {
    const served = (await align(request, post)) as Served<WorkerMessage>;
    if (request.type !== 'decode-reference') return served;
    const response = { ...served.response, stripRows, passes: 3 };
    return { response, transfer: served.transfer };
  };
}

/** An align worker that never answers `type`, so a run is guaranteed to still be waiting on it when an abort lands. */
function alignHandlerStalledOn(type: string): FakeHandler {
  const align = alignHandler();
  return (request, post) =>
    request.type === type ? new Promise<void>(() => {}) : align(request, post);
}

function stackHandler(): FakeHandler {
  return (request, post) => {
    const { id } = request;
    switch (request.type) {
      case 'crop':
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
      case 'stack-rows':
        post({ type: 'stack-progress', id, fraction: 0.5 } as WorkerMessage);
        return { response: { type: 'stacked', id }, transfer: [] };
      case 'render':
      case 'render-reference':
        return {
          response: {
            type: 'rendered',
            id,
            image: rgba(6, 4, request.type === 'render' ? 5 : 7),
          },
          transfer: [],
        };
      default:
        return { response: { type: 'added', id }, transfer: [] };
    }
  };
}

const file = (verdict: string, name = `${verdict}.jpg`) =>
  Object.assign(new Blob([verdict], { type: 'image/jpeg' }), { name });

type RunOverrides = Partial<Omit<PipelineInput, 'workers'>> & {
  readonly workers?: FakeFactory;
};

function run(verdicts: string[], overrides: RunOverrides = {}) {
  const factory =
    overrides.workers ?? createFakeFactory(alignHandler(), stackHandler());
  const progress: PipelineProgress[] = [];
  const files = verdicts.map((verdict) => file(verdict));
  const result = runPipeline({
    files,
    reference: middleIndex((overrides.files ?? files).length),
    names: files.map((each) => each.name),
    options: { quality: 'low', poolSize: 2 },
    onProgress: (update) => progress.push(update),
    ...overrides,
    workers: factory,
  });
  return { factory, progress, result };
}

/** Every request the run posted, across all of its workers. */
function everyRequest(factory: FakeFactory) {
  return [...factory.aligners, ...factory.stacks].flatMap((port) => port.sent);
}

/** How `result` settled by the next macrotask: its failure kind, 'resolved', or 'pending' when a cancelled step hangs. */
function outcomeOf(result: Promise<unknown>): Promise<string> {
  return Promise.race([
    result.then(
      () => 'resolved',
      (error: unknown) =>
        error instanceof PipelineError ? error.failure.kind : String(error),
    ),
    new Promise<string>((resolve) => {
      setTimeout(() => resolve('pending'));
    }),
  ]);
}

describe('countAligned', () => {
  it('counts the reference and the aligned frames only', () => {
    expect(
      countAligned([
        { index: 0, status: 'reference', matches: 0, inliers: 0 },
        { index: 1, status: 'aligned', matches: 1, inliers: 1 },
        { index: 2, status: 'skipped', matches: 1, inliers: 0 },
        { index: 3, status: 'unreadable', matches: 0, inliers: 0 },
        { index: 4, status: 'pending', matches: 0, inliers: 0 },
      ]),
    ).toBe(2);
  });
});

describe('runPipeline', () => {
  it('aligns every frame to the middle one, stacks, and renders through the stack worker', async () => {
    const { factory, progress, result } = run([
      'ok',
      'ok',
      'ok',
      'skip',
      'bad',
    ]);
    const exposure = await result;

    expect(exposure.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'aligned',
      'reference',
      'skipped',
      'unreadable',
    ]);
    expect(exposure.frames[3]).toMatchObject({ matches: 30, inliers: 4 });
    expect(exposure).toMatchObject({
      width: 6,
      height: 4,
      alignedCount: 3,
      totalCount: 5,
    });

    const [stack] = factory.stacks;
    const types = stack.sent.map((message) => message.type);
    expect(types).toEqual([
      'add-reference',
      'add-frame',
      'add-frame',
      'crop',
      'stack-rows',
      'render',
    ]);
    // The first picture is rendered before the run resolves, at the defaults for three frames and a 6 px long edge.
    const opening = defaultCompositeParams({ frameCount: 3, longEdge: 6 });
    expect(stack.sent[5]).toMatchObject({ type: 'render', params: opening });
    expect(exposure.opening.params).toEqual(opening);
    expect(exposure.opening.image.data[0]).toBe(5);
    expect(exposure.trailedMovers).toBe(false);
    // Pixel buffers travel as transferables, never as copies.
    expect(stack.transfers[0]).toHaveLength(1);
    expect(stack.transfers[1]).toHaveLength(2);
    expect(stack.transfers[3]).toHaveLength(0);
    expect(stack.sent[4]).toMatchObject({ rows: { start: 0, end: 5 } });
    // Two aligners for four frames; the reference goes to the first, features to both.
    expect(factory.aligners).toHaveLength(2);
    expect(factory.aligners[0].sent[0].type).toBe('decode-reference');
    expect(
      factory.aligners.map(
        (port) => port.sent.filter((m) => m.type === 'set-reference').length,
      ),
    ).toEqual([1, 1]);
    expect(factory.aligners.every((port) => port.terminated)).toBe(true);
    expect(stack.terminated).toBe(false);

    const stages = progress.map(
      (update) => `${update.stage}:${update.done}/${update.total}`,
    );
    expect(stages).toEqual([
      'reference:0/1',
      'aligning:1/5',
      'aligning:2/5',
      'aligning:3/5',
      'aligning:4/5',
      'aligning:5/5',
      'stacking:0/100',
      'stacking:50/100',
      'compositing:0/1',
    ]);
    expect(progress[0].frames.map((frame) => frame.status)).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    expect(progress.at(-1)?.frames[2].status).toBe('reference');

    const rendered = await exposure.render({
      background: 'median',
      ghostStrength: 1,
      ghostBlur: 0,
      glow: 0,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
    expect(rendered.data[0]).toBe(5);
    expect(stack.sent.at(-1)).toMatchObject({
      type: 'render',
      params: { background: 'median', ghostStrength: 1 },
    });
    const reference = await exposure.renderReference();
    expect(reference.data[0]).toBe(7);
    exposure.dispose();
    expect(stack.terminated).toBe(true);
  });

  it('sizes the reference decode from the burst length, the quality and the given budget', async () => {
    const budgetBytes = 64 * 1024 * 1024;
    const { factory, result } = run(['ok', 'ok', 'ok'], {
      options: { quality: 'standard', poolSize: 2, budgetBytes },
    });
    await result;
    expect(factory.aligners[0].sent[0]).toMatchObject({
      type: 'decode-reference',
      sizing: {
        frameCount: 3,
        budgetBytes,
        maxLongEdge: 1600,
        requestedWorkers: 2,
      },
    });
  });

  it('decodes the reference within the default budget when none is given', async () => {
    const { factory, result } = run(['ok', 'ok']);
    await result;
    expect(factory.aligners[0].sent[0]).toMatchObject({
      sizing: {
        frameCount: 2,
        budgetBytes: DEFAULT_BUDGET_BYTES,
        maxLongEdge: 1024,
        requestedWorkers: 2,
      },
    });
  });

  it('aligns every frame onto the working size of the decoded reference', async () => {
    const { factory, result } = run(['ok', 'ok', 'ok']);
    await result;
    const aligns = everyRequest(factory).filter(
      (message) => message.type === 'align',
    );
    expect(aligns).toHaveLength(2);
    expect(aligns.map((message) => message.target)).toEqual([WORKING, WORKING]);
  });

  it('gives every request across all workers its own id, numbered from 1', async () => {
    const { factory, result } = run(['ok', 'ok', 'ok', 'skip']);
    await result;
    const ids = everyRequest(factory)
      .map((message) => message.id)
      .sort((a, b) => a - b);
    expect(ids).toEqual(ids.map((_, position) => position + 1));
  });

  it('never opens more aligners than there are frames to align', async () => {
    const { factory, result } = run(['ok', 'ok'], {
      options: { quality: 'low', poolSize: 4 },
    });
    await result;
    expect(factory.aligners).toHaveLength(1);
  });

  it('opens as many aligners as the device could run when the budget allows them', async () => {
    const { factory, result } = run(['ok', 'ok', 'ok', 'ok', 'ok'], {
      options: { quality: 'low', poolSize: 3 },
    });
    await result;
    expect(factory.aligners).toHaveLength(3);
    // Only the first decoded the reference; every one of them got its features.
    expect(
      factory.aligners.map(
        (port) => port.sent.map((message) => message.type)[0],
      ),
    ).toEqual(['decode-reference', 'set-reference', 'set-reference']);
  });

  it('opens only as many aligners as the reference decode planned for', async () => {
    const align = alignHandler();
    const frugal: FakeHandler = async (request, post) => {
      const served = (await align(request, post)) as Served<WorkerMessage>;
      if (request.type !== 'decode-reference') return served;
      const response = { ...served.response, alignWorkers: 1 };
      return { response, transfer: served.transfer };
    };
    const { factory, result } = run(['ok', 'ok', 'ok', 'ok', 'ok'], {
      options: { quality: 'low', poolSize: 4 },
      workers: createFakeFactory(frugal, stackHandler()),
    });
    await result;
    expect(factory.aligners).toHaveLength(1);
  });

  it('stacks in strips, warping every aligned frame again for each strip after the first', async () => {
    const { factory, result, progress } = run(['ok', 'ok', 'ok', 'skip'], {
      workers: createFakeFactory(stripAlignHandler(2), stackHandler()),
    });
    await result;
    const [stack] = factory.stacks;
    // The crop ends at row 5: strips [0, 2), [2, 4) and [4, 5); the reference is index 1, 'skip' is index 3.
    const afterCrop = stack.sent
      .slice(stack.sent.findIndex((message) => message.type === 'crop') + 1)
      .map((message) =>
        message.type === 'add-rows'
          ? `rows ${String(message.index)}`
          : `${message.type} ${JSON.stringify(message.rows)}`,
      );
    expect(afterCrop).toEqual([
      'stack-rows {"start":0,"end":2}',
      'rows 0',
      'rows 2',
      'stack-rows {"start":2,"end":4}',
      'rows 0',
      'rows 2',
      'stack-rows {"start":4,"end":5}',
      'render undefined',
    ]);
    const warps = everyRequest(factory).filter(
      (message) => message.type === 'warp-rows',
    );
    expect(warps).toHaveLength(4);
    expect(warps[0]).toMatchObject({
      target: WORKING,
      homography: HOMOGRAPHY,
      rows: { start: 2, end: 4 },
    });
    expect(
      stack.transfers.filter(
        (_, position) => stack.sent[position].type === 'add-rows',
      ),
    ).toEqual(Array(4).fill([expect.any(ArrayBuffer)]));
    expect(factory.aligners.every((port) => port.terminations === 1)).toBe(
      true,
    );
    const stacking = progress
      .filter((update) => update.stage === 'stacking')
      .map((update) => update.done);
    // 7 units: three strips stacked and two frames warped for each of the two later strips; each stack reports half way once.
    expect(stacking).toEqual([0, 7, 29, 43, 50, 71, 86, 93]);
  });

  it('names a photo that cannot be read again for a strip', async () => {
    const align = stripAlignHandler(2);
    const { result } = run(['ok', 'ok', 'gone'], {
      workers: createFakeFactory(align, stackHandler()),
    });
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'decode_failed', name: 'gone.jpg' },
    });
  });

  it('treats an unexpected answer to a strip warp as a failure naming it', async () => {
    const align = stripAlignHandler(2);
    const confused: FakeHandler = (request, post) =>
      request.type === 'warp-rows'
        ? { response: { type: 'reference-set', id: request.id }, transfer: [] }
        : align(request, post);
    const { result } = run(['ok', 'ok', 'ok'], {
      workers: createFakeFactory(confused, stackHandler()),
    });
    await expect(result).rejects.toMatchObject({
      failure: {
        kind: 'unknown',
        message: 'Unexpected reference-set while warping again.',
      },
    });
  });

  it('aligns to the photo it is given as the reference, first or last', async () => {
    for (const reference of [0, 3]) {
      const { factory, result } = run(['a', 'b', 'c', 'd'], { reference });
      const exposure = await result;
      expect(exposure.frames.map((frame) => frame.status)).toEqual(
        [0, 1, 2, 3].map((index) =>
          index === reference ? 'reference' : 'aligned',
        ),
      );
      const decoded = factory.aligners[0].sent[0].file as Blob;
      expect(await decoded.text()).toBe('abcd'[reference]);
    }
  });

  it('drops a blurred frame before the crop and never warps it again', async () => {
    const factory = createFakeFactory(stripAlignHandler(3), stackHandler());
    const { result } = run(['ok', 'blur', 'ok', 'ok', 'ok'], {
      workers: factory,
    });
    const exposure = await result;
    expect(exposure.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'blurred',
      'reference',
      'aligned',
      'aligned',
    ]);
    expect(exposure.alignedCount).toBe(4);
    const sent = factory.stacks[0].sent;
    const drop = sent.findIndex((message) => message.type === 'drop-frame');
    expect(sent[drop]).toMatchObject({ index: 1 });
    expect(drop).toBeLessThan(
      sent.findIndex((message) => message.type === 'crop'),
    );
    const warped = factory.aligners
      .flatMap((port) => port.sent)
      .filter((message) => message.type === 'warp-rows');
    // Three aligned frames, warped again for the one strip after the first.
    expect(warped).toHaveLength(3);
    for (const message of warped)
      expect(await (message.file as Blob).text()).toBe('ok');
  });

  it('skips a frame that lines up far worse than the burst, drops it before the crop and reports it', async () => {
    const factory = createFakeFactory(stripAlignHandler(3), stackHandler());
    const { result } = run(['ok', 'astray', 'ok', 'blur', 'ok'], {
      workers: factory,
    });
    const exposure = await result;
    expect(exposure.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'skipped',
      'reference',
      'blurred',
      'aligned',
    ]);
    expect(exposure.frames[1]).toMatchObject({ matches: 120, inliers: 90 });
    const sent = factory.stacks[0].sent;
    const drops = sent.filter((message) => message.type === 'drop-frame');
    expect(drops.map((message) => message.index)).toEqual([1, 3]);
    expect(
      sent.findLastIndex((message) => message.type === 'drop-frame'),
    ).toBeLessThan(sent.findIndex((message) => message.type === 'crop'));
    const warped = factory.aligners
      .flatMap((port) => port.sent)
      .filter((message) => message.type === 'warp-rows');
    for (const message of warped)
      expect(await (message.file as Blob).text()).toBe('ok');
  });

  it('judges the blur among the frames that are aligned, not the one that went astray', async () => {
    // Counted in, the astray frame's crisp 0.4 would lift the lower median to 0.4 and blur both soft frames; left out, it is 0.1.
    const { result } = run(['blur', 'astray', 'ok', 'blur', 'ok'], {
      workers: createFakeFactory(alignHandler(), stackHandler()),
    });
    const exposure = await result;
    expect(exposure.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'skipped',
      'reference',
      'aligned',
      'aligned',
    ]);
  });

  it('warps a strip with the mesh the frame was first aligned with', async () => {
    const { factory, result } = run(['ok', 'ok', 'ok'], {
      workers: createFakeFactory(stripAlignHandler(3), stackHandler()),
    });
    await result;
    const warped = factory.aligners
      .flatMap((port) => port.sent)
      .filter((message) => message.type === 'warp-rows');
    expect(warped).not.toHaveLength(0);
    for (const message of warped) expect(message.mesh).toBe(MESH);
  });

  it('warps a strip with the kernel the frame was first aligned with', async () => {
    const { factory, result } = run(['noisy', 'ok', 'ok'], {
      workers: createFakeFactory(stripAlignHandler(3), stackHandler()),
    });
    await result;
    const warped = factory.aligners
      .flatMap((port) => port.sent)
      .filter((message) => message.type === 'warp-rows');
    const kernels = await Promise.all(
      warped.map(async (message) => [
        await (message.file as Blob).text(),
        message.kernel,
      ]),
    );
    expect(kernels).toEqual(
      expect.arrayContaining([
        ['noisy', SOFT_KERNEL],
        ['ok', SHARP_KERNEL],
      ]),
    );
  });

  it('keeps a blurred reference and judges the others against it', async () => {
    const { result } = run(['ok', 'ok', 'blur', 'ok', 'ok']);
    const exposure = await result;
    expect(exposure.frames[2].status).toBe('reference');
    expect(exposure.alignedCount).toBe(5);
  });

  it('refuses a reference outside the burst before touching a worker', async () => {
    for (const reference of [-1, 3]) {
      const { factory, result } = run(['ok', 'ok', 'ok'], { reference });
      await expect(result).rejects.toThrow(
        new RangeError(`No photo ${reference} among 3 to align to.`),
      );
      expect(factory.aligners).toHaveLength(0);
    }
  });

  it('refuses fewer than two photos before touching a worker', async () => {
    const { factory, result } = run(['ok']);
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'too_few_aligned', count: 1 },
    });
    expect(factory.aligners).toHaveLength(0);
  });

  it('fails with too_few_aligned when only the reference survives, and stops every worker', async () => {
    const { factory, result } = run(['skip', 'bad', 'ok', 'skip', 'bad']);
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'too_few_aligned', count: 1 },
    });
    expect(factory.aligners.every((port) => port.terminated)).toBe(true);
    expect(factory.stacks[0].terminated).toBe(true);
  });

  it('names the reference file when it cannot be decoded', async () => {
    const files = [
      file('ok', 'a.jpg'),
      file('bad', 'IMG_0042.HEIC'),
      file('ok', 'c.jpg'),
    ];
    const { result } = run([], {
      files,
      names: files.map((each) => each.name),
    });
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'decode_failed', name: 'IMG_0042.HEIC' },
    });
  });

  it('wraps a worker error as an unknown failure', async () => {
    const { result } = run(['crash', 'ok', 'ok']);
    await expect(result).rejects.toBeInstanceOf(PipelineError);
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'unknown', message: 'kernel exploded' },
    });
  });

  it('rejects with the abort and terminates the workers when cancelled mid-way', async () => {
    const controller = new AbortController();
    const { factory, result } = run(['ok', 'ok', 'ok'], {
      workers: createFakeFactory(
        alignHandlerStalledOn('align'),
        stackHandler(),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(
        everyRequest(factory).filter((m) => m.type === 'align'),
      ).toHaveLength(2),
    );
    controller.abort();
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'cancelled' },
    });
    expect(factory.aligners.every((port) => port.terminated)).toBe(true);
    expect(factory.stacks[0].terminated).toBe(true);
  });

  it('cancels promptly when the abort lands while the reference is still decoding', async () => {
    const controller = new AbortController();
    const { factory, result } = run(['ok', 'ok'], {
      workers: createFakeFactory(
        alignHandlerStalledOn('decode-reference'),
        stackHandler(),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(factory.aligners[0].sent.map((m) => m.type)).toEqual([
        'decode-reference',
      ]),
    );
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
    expect(factory.aligners[0].terminated).toBe(true);
  });

  it('cancels promptly when the abort lands while the aligners are taking the reference', async () => {
    const controller = new AbortController();
    const { factory, result } = run(['ok', 'ok', 'ok'], {
      workers: createFakeFactory(
        alignHandlerStalledOn('set-reference'),
        stackHandler(),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(
        everyRequest(factory).filter((m) => m.type === 'set-reference'),
      ).toHaveLength(2),
    );
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
  });

  it('cancels promptly when the abort lands while the crop is being worked out', async () => {
    const controller = new AbortController();
    const stack = stackHandler();
    const { factory, result } = run(['ok', 'ok'], {
      workers: createFakeFactory(alignHandler(), (request, post) =>
        request.type === 'crop'
          ? new Promise<void>(() => {})
          : stack(request, post),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(factory.stacks[0].sent.map((m) => m.type)).toContain('crop'),
    );
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
  });

  it('cancels promptly when the abort lands while a blurred frame is being dropped', async () => {
    const controller = new AbortController();
    const stack = stackHandler();
    const { factory, result } = run(['ok', 'ok', 'blur'], {
      workers: createFakeFactory(alignHandler(), (request, post) =>
        request.type === 'drop-frame'
          ? new Promise<void>(() => {})
          : stack(request, post),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(factory.stacks[0].sent.map((m) => m.type)).toContain('drop-frame'),
    );
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
  });

  it('cancels promptly when the abort lands while a strip is being warped again', async () => {
    const controller = new AbortController();
    const strips = stripAlignHandler(2);
    const { factory, result } = run(['ok', 'ok', 'ok'], {
      workers: createFakeFactory(
        (request, post) =>
          request.type === 'warp-rows'
            ? new Promise<void>(() => {})
            : strips(request, post),
        stackHandler(),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(everyRequest(factory).map((m) => m.type)).toContain('warp-rows'),
    );
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
  });

  it('opens a portrait result with the look of its long edge, the height', async () => {
    const stack = stackHandler();
    const rect = { x: 0, y: 0, width: 4, height: 1600 };
    const { result } = run(['ok', 'ok'], {
      workers: createFakeFactory(alignHandler(), (request, post) =>
        request.type === 'crop'
          ? {
              response: {
                type: 'cropped',
                id: request.id,
                rect,
                frameCount: 2,
              },
              transfer: [],
            }
          : stack(request, post),
      ),
    });
    expect((await result).opening.params).toEqual(
      defaultCompositeParams({ frameCount: 2, longEdge: 1600 }),
    );
  });

  it('cancels promptly when the abort lands while the first picture is being rendered', async () => {
    const controller = new AbortController();
    const stack = stackHandler();
    const { factory, progress, result } = run(['ok', 'ok'], {
      workers: createFakeFactory(alignHandler(), (request, post) =>
        request.type === 'render'
          ? new Promise<void>(() => {})
          : stack(request, post),
      ),
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(factory.stacks[0].sent.map((m) => m.type)).toContain('render'),
    );
    expect(progress.at(-1)?.stage).toBe('compositing');
    controller.abort();
    expect(await outcomeOf(result)).toBe('cancelled');
    expect(factory.stacks[0].terminated).toBe(true);
  });

  it('fails with the cause when the first picture cannot be rendered, and stops the stack worker', async () => {
    const stack = stackHandler();
    const { factory, result } = run(['ok', 'ok'], {
      workers: createFakeFactory(alignHandler(), (request, post) => {
        if (request.type === 'render') throw new Error('kernel exploded');
        return stack(request, post);
      }),
    });
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'unknown', message: 'kernel exploded' },
    });
    expect(factory.stacks[0].terminated).toBe(true);
  });

  it('stops the stack worker when the signal aborts after the result is ready', async () => {
    const controller = new AbortController();
    const { factory, result } = run(['ok', 'ok'], {
      signal: controller.signal,
    });
    await result;
    const [stack] = factory.stacks;
    expect(stack.terminated).toBe(false);
    controller.abort();
    expect(stack.terminated).toBe(true);
  });

  it('lets go of the signal on dispose, so a later abort no longer touches the workers', async () => {
    const controller = new AbortController();
    const { factory, result } = run(['ok', 'ok'], {
      signal: controller.signal,
    });
    const exposure = await result;
    exposure.dispose();
    controller.abort();
    expect(factory.stacks[0].terminations).toBe(1);
    expect(factory.aligners.map((port) => port.terminations)).toEqual([1]);
  });

  it('reports a burst with no common area as its own failure', async () => {
    const stack = stackHandler();
    const { result } = run(['ok', 'ok'], {
      workers: createFakeFactory(alignHandler(), (request, post) => {
        if (request.type === 'crop') throw new Error(NO_OVERLAP_MESSAGE);
        return stack(request, post);
      }),
    });
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'no_overlap' },
    });
  });

  it('treats an unexpected reference response as a failure naming it', async () => {
    const { result } = run(['ok', 'ok'], {
      workers: createFakeFactory(
        (request) => ({
          response: { type: 'reference-set', id: request.id },
          transfer: [],
        }),
        stackHandler(),
      ),
    });
    await expect(result).rejects.toMatchObject({
      failure: {
        kind: 'unknown',
        message: 'Unexpected reference-set while decoding the reference.',
      },
    });
  });

  it('treats an unexpected align response as a failure naming it', async () => {
    const align = alignHandler();
    const { result } = run(['ok', 'ok'], {
      workers: createFakeFactory(
        (request, post) =>
          request.type === 'align'
            ? {
                response: { type: 'reference-set', id: request.id },
                transfer: [],
              }
            : align(request, post),
        stackHandler(),
      ),
    });
    await expect(result).rejects.toMatchObject({
      failure: {
        kind: 'unknown',
        message: 'Unexpected reference-set while aligning.',
      },
    });
  });
});
