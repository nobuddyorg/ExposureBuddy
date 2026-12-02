import { describe, expect, it, vi } from 'vitest';

import { createFakeFactory } from './fakeWorkers.test-support';
import {
  alignHandler,
  alignHandlerStalledOn,
  everyRequest,
  outcomeOf,
  run,
  stackHandler,
  stripAlignHandler,
} from './runPipeline.test-support';

describe('runPipeline, cancelled', () => {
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
});
