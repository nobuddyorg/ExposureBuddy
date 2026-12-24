import { describe, expect, it } from 'vitest';

import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import type { Served, WorkerMessage } from '../vision/pipeline/protocol';
import { NO_OVERLAP_MESSAGE } from '../vision/pipeline/protocol';
import { defaultCompositeParams } from '../vision/stack/compositeParams';
import { GHOSTS_EVERYWHERE } from '../vision/stack/ghostMask';
import { PipelineError } from './failure';
import {
  createFakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { countAligned } from './runPipeline';
import {
  WORKING,
  alignHandler,
  everyRequest,
  file,
  run,
  stackHandler,
} from './runPipeline.test-support';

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
    // Every aligner looks for features in its frames the way the reference's were found.
    for (const port of factory.aligners)
      expect(port.sent.find((m) => m.type === 'set-reference')).toMatchObject({
        smoothingRadius: 1,
      });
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

  it('names the first unreadable file when no photo but the reference could be read', async () => {
    const files = [
      file('ok', 'a.jpg'),
      file('bad', 'b.heic'),
      file('bad', 'c.heic'),
    ];
    const { result } = run([], {
      files,
      reference: 0,
      names: files.map((each) => each.name),
    });
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'decode_failed', name: 'b.heic' },
    });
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

  it('fails when the stack worker does not start while the reference is still decoding', async () => {
    const { factory, result } = run(['ok', 'ok']);
    factory.stacks[0].emitError('Failed to load worker script');
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'unknown', message: 'Failed to load worker script' },
    });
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
