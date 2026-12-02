import { describe, expect, it, vi } from 'vitest';

import type { WorkerMessage } from '../vision/pipeline/protocol';
import {
  createFakeFactory,
  rgba,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { alignHandler, run, stackHandler } from './runPipeline.test-support';

const ASSET_BASE = 'https://example.test/ml';
const HOLES = { width: 6, height: 4, data: new Uint8Array(24).fill(255) };

/** The fake stack, which says `unseen` pixels of its 6 × 4 crop were seen by no frame, and hands them over when asked. */
function unseenStack(unseen: number): FakeHandler {
  const stack = stackHandler();
  return (request, post) => {
    const { id } = request;
    if (request.type === 'stack-rows')
      return { response: { type: 'stacked', id, unseen }, transfer: [] };
    if (request.type === 'take-unseen')
      return {
        response: {
          type: 'unseen',
          id,
          image: rgba(6, 4, 3),
          holes: { ...HOLES, data: HOLES.data.slice() },
        } as WorkerMessage,
        transfer: [],
      };
    return stack(request, post);
  };
}

/** A fill worker that reports the model's bytes and one pass, and answers with the picture in 8s and the holes it got. */
const fillHandler: FakeHandler = (request, post) => {
  const { id } = request;
  const progress = (phase: string, done: number, total: number) =>
    post({ type: 'fill-progress', id, phase, done, total } as WorkerMessage);
  progress('model', 3 * 1024 * 1024, 56 * 1024 * 1024);
  progress('fill', 0, 1);
  progress('fill', 1, 1);
  return {
    response: {
      type: 'filled',
      id,
      image: rgba(6, 4, 8),
      holes: request.holes,
    } as WorkerMessage,
    transfer: [],
  };
};

function workers(unseen: number, fill: FakeHandler = fillHandler) {
  return createFakeFactory(
    alignHandler(),
    unseenStack(unseen),
    undefined,
    fill,
  );
}

const learning = (unseen: number, fill?: FakeHandler) => ({
  workers: workers(unseen, fill),
  options: {
    quality: 'low' as const,
    poolSize: 2,
    learnedFill: { assetBase: ASSET_BASE },
  },
});

describe('runPipeline, the learned fill', () => {
  it('fills what no photo showed from its surroundings unless asked for the model', async () => {
    const factory = workers(6);
    const { result } = run(['ok', 'ok', 'ok'], { workers: factory });
    const exposure = await result;
    expect(exposure.fill).toEqual({ kind: 'surround' });
    expect(factory.fills).toHaveLength(0);
  });

  it('starts no model when every pixel was seen', async () => {
    const options = learning(0);
    const { result } = run(['ok', 'ok', 'ok'], options);
    expect((await result).fill).toEqual({ kind: 'surround' });
    expect(options.workers.fills).toHaveLength(0);
    expect(
      options.workers.stacks[0].sent.map((request) => request.type),
    ).not.toContain('take-unseen');
  });

  it('has a worker of its own invent the unseen area, and the stack take it, before the opening render', async () => {
    const options = learning(6);
    const { progress, result } = run(['ok', 'ok', 'ok'], options);
    const exposure = await result;
    const stack = options.workers.stacks[0].sent.map((request) => request.type);
    expect(stack.slice(-3)).toEqual(['take-unseen', 'adopt-fill', 'render']);
    const [filler] = options.workers.fills;
    expect(filler.sent).toEqual([
      expect.objectContaining({
        type: 'fill',
        assetBase: ASSET_BASE,
        image: rgba(6, 4, 3),
        holes: HOLES,
      }),
    ]);
    const [image, holes] = [filler.sent[0].image, filler.sent[0].holes] as {
      data: { buffer: ArrayBuffer };
    }[];
    expect(filler.transfers[0]).toEqual([image.data.buffer, holes.data.buffer]);
    expect(options.workers.stacks[0].sent.at(-2)).toMatchObject({
      type: 'adopt-fill',
      image: rgba(6, 4, 8),
    });
    expect(filler.terminated).toBe(true);
    expect(exposure.fill).toEqual({ kind: 'learned', invented: HOLES });
    expect(exposure.unseenShare).toBe(0.25);

    const steps = progress
      .filter(({ stage }) => stage === 'fill-model' || stage === 'filling')
      .map(({ stage, done, total }) => [stage, done, total]);
    expect(steps).toEqual([
      ['fill-model', 0, 0],
      ['fill-model', 3 * 1024 * 1024, 56 * 1024 * 1024],
      ['filling', 0, 1],
      ['filling', 1, 1],
    ]);
    expect(progress.at(-1)?.stage).toBe('compositing');
  });

  it('keeps the fill from the surroundings and says why when the model fails, and still opens the picture', async () => {
    const options = learning(6, () => {
      throw new Error('out of memory');
    });
    const { result } = run(['ok', 'ok', 'ok'], options);
    const exposure = await result;
    expect(exposure.fill).toEqual({ kind: 'failed', message: 'out of memory' });
    const stack = options.workers.stacks[0].sent.map((request) => request.type);
    expect(stack).not.toContain('adopt-fill');
    expect(stack.at(-1)).toBe('render');
    expect(options.workers.fills[0].terminated).toBe(true);
    expect(exposure.opening.image).toEqual(rgba(6, 4, 5));
  });

  it('reports a worker that dies outright as a failure of the model', async () => {
    const options = learning(6, () => new Promise<void>(() => {}));
    const { result } = run(['ok', 'ok', 'ok'], options);
    await vi.waitFor(() => expect(options.workers.fills).toHaveLength(1));
    options.workers.fills[0].emitError('The worker failed to start.');
    expect((await result).fill).toEqual({
      kind: 'failed',
      message: 'The worker failed to start.',
    });
  });

  it('ends the run when cancelled while the model works, and stops its worker', async () => {
    const controller = new AbortController();
    const options = learning(6, () => new Promise<void>(() => {}));
    const { result } = run(['ok', 'ok', 'ok'], {
      ...options,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(options.workers.fills).toHaveLength(1));
    controller.abort();
    await expect(result).rejects.toMatchObject({
      failure: { kind: 'cancelled' },
    });
    expect(options.workers.fills[0].terminated).toBe(true);
    expect(options.workers.stacks[0].terminated).toBe(true);
  });
});
