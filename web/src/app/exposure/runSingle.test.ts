import { isDeepStrictEqual } from 'node:util';

import { describe, expect, it } from 'vitest';

import { DEFAULT_SINGLE_PARAMS } from '../vision/effects/effectParams';
import type { FoundInstances } from '../vision/effects/instanceMask';
import { NO_EDIT } from '../vision/effects/peopleEdit';
import type { SingleWorkerResponse } from '../vision/pipeline/singleProtocol';
import {
  createFakeFactory,
  rgba,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { runSinglePhoto, type SingleProgress } from './runSingle';
import { toPipelineFailure } from './failure';

const PREVIEWED = {
  effect: 'liquid',
  strength: 0.9,
  angle: 0,
  grow: 0.4,
  people: NO_EDIT,
} as const;

// One person in a 4 × 3 detection: what the worker found, which the result and the preview's worker are handed.
const PEOPLE: FoundInstances = {
  width: 4,
  height: 3,
  instances: [
    {
      score: 0.9,
      bounds: { x: 1, y: 0, width: 1, height: 2 },
      data: Uint8Array.of(255, 255),
    },
  ],
};

const unused: FakeHandler = () => {
  throw new Error('not a burst worker');
};

/** A single-photo worker; effect renders after the first `answeredRenders` never answer; previews at `previewLongEdge`. */
function setup(
  found: boolean,
  {
    answeredRenders = Infinity,
    previewLongEdge = 2400,
    adopts = true,
    downscales = true,
  } = {},
) {
  let renders = 0;
  const handler: FakeHandler = (message, post) => {
    const { id } = message;
    switch (message.type) {
      case 'single-downscale':
        if (!downscales) return new Promise<never>(() => {});
        return {
          response: {
            type: 'single-downscaled',
            id,
            image: rgba(4, 3, 1),
          } as SingleWorkerResponse,
          transfer: [],
        };
      case 'single-adopt':
        if (!adopts) throw new Error('The copy shows nobody.');
        return {
          response: { type: 'single-adopted', id },
          transfer: [],
        };
      case 'single-prepare':
        post({
          type: 'single-progress',
          id,
          stage: 'model',
          done: 3,
          total: 9,
        } as SingleWorkerResponse);
        return {
          response: {
            type: 'single-prepared',
            id,
            width: 8,
            height: 6,
            found,
            people: PEOPLE,
          } as SingleWorkerResponse,
          transfer: [],
        };
      case 'single-render':
        renders += 1;
        if (renders > answeredRenders) return new Promise<never>(() => {});
        return {
          response: {
            type: 'single-rendered',
            id,
            image: isDeepStrictEqual(message.params, PREVIEWED)
              ? rgba(4, 3, 5)
              : rgba(8, 6, 7),
          } as SingleWorkerResponse,
          transfer: [],
        };
      case 'single-render-original':
        return {
          response: {
            type: 'single-rendered',
            id,
            image: rgba(8, 6, 9),
          } as SingleWorkerResponse,
          transfer: [],
        };
      default:
        throw new Error(`unexpected ${message.type}`);
    }
  };
  const workers = createFakeFactory(unused, unused, handler);
  const progress: SingleProgress[] = [];
  const run = (signal?: AbortSignal) =>
    runSinglePhoto({
      file: new Blob(['x']),
      workers,
      longEdge: 2400,
      detectionLongEdge: 1600,
      previewLongEdge,
      assetBase: 'https://example.test/ml',
      detail: 'fast',
      onProgress: (p) => progress.push(p),
      signal,
    });
  return { workers, progress, run };
}

describe('runSinglePhoto', () => {
  it('asks one worker to prepare the photo with the size and the asset folder, and forwards its progress', async () => {
    const { workers, progress, run } = setup(true);
    await run();
    expect(workers.singles).toHaveLength(1);
    expect(workers.singles[0].sent[0]).toMatchObject({
      type: 'single-prepare',
      longEdge: 2400,
      detectionLongEdge: 1600,
      assetBase: 'https://example.test/ml',
    });
    expect(progress).toEqual([
      { stage: 'model', done: 3, total: 9 },
      { stage: 'render', done: 0, total: 1 },
    ]);
  });

  it('resolves with the photo size and who was found, and renders effects and the original through the worker', async () => {
    const { workers, run } = setup(true);
    const result = await run();
    expect([result.width, result.height]).toEqual([8, 6]);
    expect(result.people).toEqual(PEOPLE);
    expect(result.opening.params).toBe(DEFAULT_SINGLE_PARAMS);
    expect(result.opening.image.data[0]).toBe(7);
    expect(workers.singles[0].sent[1]).toMatchObject({
      type: 'single-render',
      params: DEFAULT_SINGLE_PARAMS,
    });
    const params = {
      effect: 'smoke',
      strength: 0.3,
      angle: 10,
      grow: 0,
      people: NO_EDIT,
    } as const;
    expect((await result.render(params)).data[0]).toBe(7);
    expect((await result.renderReference()).data[0]).toBe(9);
    expect(workers.singles[0].sent.map((m) => m.type)).toEqual([
      'single-prepare',
      'single-render',
      'single-render',
      'single-render-original',
    ]);
    expect(workers.singles[0].sent[2]).toMatchObject({ params });
  });

  it('keeps the worker alive until disposed, then ends it', async () => {
    const { workers, run } = setup(true);
    const result = await run();
    expect(workers.singles[0].terminated).toBe(false);
    result.dispose();
    expect(workers.singles[0].terminated).toBe(true);
  });

  it('fails with no_people, and ends the worker, when nobody was found', async () => {
    const { workers, run } = setup(false);
    const error = await run().catch((cause: unknown) => cause);
    expect(toPipelineFailure(error)).toEqual({ kind: 'no_people' });
    expect(workers.singles[0].terminated).toBe(true);
  });

  it('ends the worker when the signal aborts, and rejects as cancelled', async () => {
    const { workers, run } = setup(true);
    const controller = new AbortController();
    const pending = run(controller.signal);
    controller.abort();
    expect(
      toPipelineFailure(await pending.catch((cause: unknown) => cause)),
    ).toEqual({ kind: 'cancelled' });
    expect(workers.singles[0].terminated).toBe(true);
  });

  it('ends the worker when it fails outright', async () => {
    const { workers, run } = setup(true);
    const pending = run();
    workers.singles[0].emitError('The worker failed to start.');
    await expect(pending).rejects.toThrow('The worker failed to start.');
    expect(workers.singles[0].terminated).toBe(true);
  });

  it('numbers its requests 1, 2, 3, 4 in the order they are sent', async () => {
    const { workers, run } = setup(true);
    const result = await run();
    await result.render(DEFAULT_SINGLE_PARAMS);
    await result.renderReference();
    expect(workers.singles[0].sent.map((m) => m.id)).toEqual([1, 2, 3, 4]);
  });

  it('ends the worker of a finished result when the signal aborts afterwards', async () => {
    const { workers, run } = setup(true);
    const controller = new AbortController();
    await run(controller.signal);
    expect(workers.singles[0].terminated).toBe(false);
    controller.abort();
    expect(workers.singles[0].terminations).toBe(1);
  });

  it('does not end the worker a second time when a disposed result is aborted', async () => {
    const { workers, run } = setup(true);
    const controller = new AbortController();
    const result = await run(controller.signal);
    result.dispose();
    controller.abort();
    expect(workers.singles[0].terminations).toBe(1);
  });

  it('does not end the worker a second time when a failed run is aborted', async () => {
    const { workers, run } = setup(false);
    const controller = new AbortController();
    await run(controller.signal).catch(() => {});
    controller.abort();
    expect(workers.singles[0].terminations).toBe(1);
  });

  it('ends the worker and rejects as cancelled when the signal aborts during the first render', async () => {
    const { workers, progress, run } = setup(true, { answeredRenders: 0 });
    const controller = new AbortController();
    const pending = run(controller.signal);
    await expect.poll(() => progress.at(-1)?.stage).toBe('render');
    controller.abort();
    expect(
      toPipelineFailure(await pending.catch((cause: unknown) => cause)),
    ).toEqual({ kind: 'cancelled' });
    expect(workers.singles[0].terminated).toBe(true);
  });

  it('rejects a render that is waiting when the signal aborts', async () => {
    const { run } = setup(true, { answeredRenders: 1 });
    const controller = new AbortController();
    const result = await run(controller.signal);
    const pending = result.render(DEFAULT_SINGLE_PARAMS);
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
  });

  it('rejects a waiting reference render when the signal aborts', async () => {
    const { run } = setup(true);
    const controller = new AbortController();
    const result = await run(controller.signal);
    controller.abort();
    await expect(result.renderReference()).rejects.toThrow('cancelled');
  });

  describe('with a preview', () => {
    it('offers no preview when it would not save enough over the output', async () => {
      const { workers, run } = setup(true, { previewLongEdge: 1700 });
      const result = await run();
      expect(result.preview).toBeUndefined();
      expect(workers.singles).toHaveLength(1);
    });

    it('has a second worker adopt a copy at the preview size, and renders previews there', async () => {
      const { workers, run } = setup(true, { previewLongEdge: 960 });
      const result = await run();
      expect(workers.singles).toHaveLength(2);
      const [photo, preview] = workers.singles;
      const image = await result.preview?.(PREVIEWED);
      expect([image?.width, image?.height]).toEqual([4, 3]);
      expect(photo.sent.map((m) => m.type)).toEqual([
        'single-prepare',
        'single-render',
        'single-downscale',
      ]);
      expect(photo.sent[2]).toMatchObject({ longEdge: 960 });
      expect(preview.sent.map((m) => m.type)).toEqual([
        'single-adopt',
        'single-render',
      ]);
      expect(preview.sent[0]).toMatchObject({
        image: rgba(4, 3, 1),
        people: PEOPLE,
      });
      // The photo moves; the people are copied, since the result keeps them.
      expect(preview.transfers[0]).toEqual([rgba(4, 3, 1).data.buffer]);
      expect(preview.sent[1]).toMatchObject({ params: PREVIEWED });
      // The output still renders in the photo's own worker.
      expect((await result.render(PREVIEWED)).width).toBe(4);
      expect(photo.sent.at(-1)).toMatchObject({ type: 'single-render' });
    });

    it('numbers the requests of both workers in one sequence', async () => {
      const { workers, run } = setup(true, { previewLongEdge: 960 });
      const result = await run();
      await result.preview?.(PREVIEWED);
      expect([
        ...workers.singles[0].sent.map((m) => m.id),
        ...workers.singles[1].sent.map((m) => m.id),
      ]).toEqual([1, 2, 3, 4, 5]);
    });

    it('ends both workers when disposed, and when the signal aborts', async () => {
      const disposed = setup(true, { previewLongEdge: 960 });
      (await disposed.run()).dispose();
      expect(disposed.workers.singles.map((w) => w.terminations)).toEqual([
        1, 1,
      ]);
      const aborted = setup(true, { previewLongEdge: 960 });
      const controller = new AbortController();
      await aborted.run(controller.signal);
      controller.abort();
      expect(aborted.workers.singles.map((w) => w.terminations)).toEqual([
        1, 1,
      ]);
    });

    it('rejects a preview as cancelled when the signal aborts while the copy is made', async () => {
      const { run } = setup(true, { previewLongEdge: 960, downscales: false });
      const controller = new AbortController();
      const result = await run(controller.signal);
      controller.abort();
      await expect(result.preview?.(PREVIEWED)).rejects.toThrow('cancelled');
    });

    it('rejects a preview when the copy could not be made', async () => {
      const { run } = setup(true, { previewLongEdge: 960, adopts: false });
      const result = await run();
      await expect(result.preview?.(PREVIEWED)).rejects.toThrow(
        'The copy shows nobody.',
      );
    });
  });
});
