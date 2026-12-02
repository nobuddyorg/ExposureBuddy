import { describe, expect, it, vi } from 'vitest';

import type { WorkerMessage } from '../vision/pipeline/protocol';
import { fillLearned, type FillStep } from './burstFill';
import {
  createFakeFactory,
  createFakePort,
  rgba,
  type FakeHandler,
  type FakePort,
} from './fakeWorkers.test-support';
import { isAbortError } from './workerPort';

const HOLES = { width: 2, height: 2, data: new Uint8Array(4).fill(255) };
const never: FakeHandler = () => new Promise<void>(() => {});

/** A stack worker that hands its 2 × 2 unseen area over and takes any fill. */
const stackHandler: FakeHandler = (request) => ({
  response: (request.type === 'take-unseen'
    ? { type: 'unseen', id: request.id, image: rgba(2, 2), holes: HOLES }
    : { type: 'added', id: request.id }) as WorkerMessage,
  transfer: [],
});

const fillHandler: FakeHandler = (request) => ({
  response: {
    type: 'filled',
    id: request.id,
    image: rgba(2, 2, 9),
    holes: request.holes,
  } as WorkerMessage,
  transfer: [],
});

function stepOf(stack: FakePort, fill: FakeHandler, signal?: AbortSignal) {
  let id = 0;
  const workers = createFakeFactory(never, never, undefined, fill);
  const step: FillStep = {
    workers,
    stack,
    signal,
    nextId: () => (id += 1),
    emit: () => {},
  };
  return { step, workers };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The fill was expected to be cancelled.');
}

describe('fillLearned', () => {
  it('hands the fill to the stack worker with its pixels moved, not copied', async () => {
    const stack = createFakePort(stackHandler);
    const { step } = stepOf(stack, fillHandler);
    await expect(fillLearned(step, '/ml')).resolves.toEqual({
      kind: 'learned',
      invented: HOLES,
    });
    const adopt = stack.sent.findIndex(({ type }) => type === 'adopt-fill');
    const { image } = stack.sent[adopt] as unknown as {
      image: { data: { buffer: ArrayBuffer } };
    };
    expect(stack.transfers[adopt]).toEqual([image.data.buffer]);
  });

  it('is cancelled while the stack worker hands the area over, before any model starts', async () => {
    const controller = new AbortController();
    const { step, workers } = stepOf(
      createFakePort(never),
      fillHandler,
      controller.signal,
    );
    const filling = fillLearned(step, '/ml');
    controller.abort();
    expect(isAbortError(await rejection(filling))).toBe(true);
    expect(workers.fills).toHaveLength(0);
  });

  it('is cancelled, not reported as a failure of the model, while the model works', async () => {
    const controller = new AbortController();
    const { step, workers } = stepOf(
      createFakePort(stackHandler),
      never,
      controller.signal,
    );
    const filling = fillLearned(step, '/ml');
    await vi.waitFor(() => expect(workers.fills).toHaveLength(1));
    controller.abort();
    expect(isAbortError(await rejection(filling))).toBe(true);
    expect(workers.fills[0].terminated).toBe(true);
  });

  it('is cancelled while the stack worker takes the fill', async () => {
    const controller = new AbortController();
    const stack = createFakePort((request, post) =>
      request.type === 'adopt-fill'
        ? never(request, post)
        : stackHandler(request, post),
    );
    const { step } = stepOf(stack, fillHandler, controller.signal);
    const filling = fillLearned(step, '/ml');
    await vi.waitFor(() =>
      expect(stack.sent.map(({ type }) => type)).toContain('adopt-fill'),
    );
    controller.abort();
    expect(isAbortError(await rejection(filling))).toBe(true);
  });
});
