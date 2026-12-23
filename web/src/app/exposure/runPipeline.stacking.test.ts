import { describe, expect, it } from 'vitest';

import { SHARP_KERNEL, SOFT_KERNEL } from '../vision/warp/warp';
import {
  createFakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import {
  HOMOGRAPHY,
  MESH,
  WORKING,
  alignHandler,
  everyRequest,
  run,
  stackHandler,
  stripAlignHandler,
} from './runPipeline.test-support';

describe('runPipeline, what goes into the stack', () => {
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
    for (const message of warped) expect(message.mesh).toEqual(MESH);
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
});
