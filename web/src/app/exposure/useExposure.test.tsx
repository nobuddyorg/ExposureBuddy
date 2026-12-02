// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import { FINDER_BYTES } from '../vision/pipeline/moverFinders';
import type { Served, WorkerMessage } from '../vision/pipeline/protocol';
import type { DeviceProfile } from './deviceProfile';
import {
  createFakeFactory,
  fakeSearch,
  rgba,
  type FakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { middleIndex } from './pickedPhotos';
import { useExposure, type Burst } from './useExposure';

const WORKING = { width: 4, height: 4 };

/** An align worker that reads the file's text as its verdict: 'skip', 'bad' (as the reference), or anything else for aligned. */
function alignHandler(): FakeHandler {
  return async (request) => {
    const { id } = request;
    if (request.type === 'decode-reference') {
      if ((await (request.file as Blob).text()) === 'bad')
        return { response: { type: 'unreadable', id }, transfer: [] };
      const image = rgba(WORKING.width, WORKING.height);
      return {
        response: {
          type: 'reference-decoded',
          id,
          image,
          source: WORKING,
          alignWorkers: (request.sizing as { requestedWorkers: number })
            .requestedWorkers,
          stripRows: WORKING.height,
          passes: 1,
          features: {
            ...WORKING,
            keypoints: [],
            descriptors: new Uint32Array(0),
          },
          sharpness: 1,
        },
        transfer: [],
      };
    }
    if (request.type === 'set-reference')
      return { response: { type: 'reference-set', id }, transfer: [] };
    if (request.type === 'warp-rows')
      return {
        response: {
          type: 'warped-rows',
          id,
          frame: {
            image: rgba(WORKING.width, WORKING.height),
            coverage: new Uint8Array(16).fill(1),
          },
        },
        transfer: [],
      };
    const verdict = await (request.file as Blob).text();
    if (verdict === 'skip')
      return {
        response: { type: 'skipped', id, matches: 1, inliers: 0 },
        transfer: [],
      };
    return {
      response: {
        type: 'aligned',
        id,
        frame: {
          image: rgba(WORKING.width, WORKING.height),
          coverage: new Uint8Array(16).fill(1),
        },
        homography: Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1),
        kernel: { b: 0, c: 0.5 },
        matches: 9,
        inliers: 9,
        sharpness: 1,
      },
      transfer: [],
    };
  };
}

const oneMaskPerItem = (request: Record<string, unknown>) =>
  (request.items as unknown[]).map(() => ({
    width: 1,
    height: 1,
    data: new Uint8Array(1),
  }));

/** A single-photo worker that searches the photos, finds one mask per photo, and draws the trails again from masks it is given. */
const moversHandler: FakeHandler = (request, post) =>
  request.type === 'movers-search'
    ? fakeSearch(request, post)
    : moversAnswer(request);

const moversAnswer = (request: WorkerMessage & Record<string, unknown>) => ({
  response: (request.type === 'movers-trail'
    ? {
        type: 'movers-trailed',
        id: request.id,
        trail: { sum: { width: 1, height: 1 }, frames: 1 },
      }
    : {
        type: 'movers-masked',
        id: request.id,
        masks: oneMaskPerItem(request),
        standing: oneMaskPerItem(request),
        shadows: oneMaskPerItem(request),
      }) as unknown as WorkerMessage,
  transfer: [],
});

const stackHandler: FakeHandler = (request) => {
  const { id } = request;
  if (request.type === 'crop') {
    return {
      response: {
        type: 'cropped',
        id,
        ...WORKING,
        rect: { x: 0, y: 0, ...WORKING },
        frameCount: 2,
      },
      transfer: [],
    };
  }
  if (request.type === 'stack-rows')
    return { response: { type: 'stacked', id, unseen: 0 }, transfer: [] };
  return { response: { type: 'added', id }, transfer: [] };
};

/** The align handler, except that a photo whose text is `verdict` is never answered, so the run stays on that step. */
function hangingOn(verdict: string): FakeHandler {
  const align = alignHandler();
  return async (request, post): Promise<Served<WorkerMessage>> => {
    if (
      request.type === 'align' &&
      (await (request.file as Blob).text()) === verdict
    )
      return new Promise<never>(() => {});
    return (await align(request, post)) as Served<WorkerMessage>;
  };
}

const file = (verdict: string) =>
  new File([verdict], `${verdict}.jpg`, { type: 'image/jpeg' });

/** The files as a burst aligned to its middle photo. */
const burst = (files: File[]): Burst => ({
  files,
  reference: middleIndex(files.length),
});

const pending = { status: 'pending' };

/** A device that could run `poolSize` align workers, with the default budget. */
function device(poolSize: number): DeviceProfile {
  return { poolSize, budgetBytes: DEFAULT_BUDGET_BYTES };
}

describe('useExposure', () => {
  it('starts idle, reports progress while running, and ends ready with the result', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(3)));
    expect(result.current.state.status).toBe('idle');

    act(() =>
      result.current.start(
        burst([file('ok'), file('ok'), file('ok')]),
        'standard',
      ),
    );
    // The pipeline's first report, one pending frame per photo, has already replaced the initial progress.
    expect(result.current.state).toMatchObject({
      status: 'running',
      progress: { stage: 'reference', frames: [pending, pending, pending] },
    });

    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    const { state } = result.current;
    if (state.status !== 'ready') throw new Error('unreachable');
    expect(state.result).toMatchObject({ alignedCount: 3, totalCount: 3 });
    // A pool of 3, capped by the two frames to align.
    expect(factory.aligners).toHaveLength(2);
  });

  it("searches for movers in every frame, from the page's own model folder, when the burst asks for it", async () => {
    const factory = createFakeFactory(
      alignHandler(),
      stackHandler,
      moversHandler,
    );
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() =>
      result.current.start(
        {
          ...burst([file('ok'), file('ok')]),
          movers: { look: 'blur', detail: 'fast', standingBlur: 0 },
        },
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.singles[0].sent[0]).toMatchObject({
      type: 'movers-search',
      detail: 'fast',
      assetBase: `${window.location.origin}/ml`,
    });
  });

  describe('the workers that search for movers', () => {
    const roomy = { poolSize: 2, budgetBytes: 4 * FINDER_BYTES };
    const searchOn = async (profile: DeviceProfile) => {
      const factory = createFakeFactory(
        alignHandler(),
        stackHandler,
        moversHandler,
      );
      const { result } = renderHook(() => useExposure(factory, profile));
      // The browser is asked where the model runs once the hook is mounted.
      await act(async () => {});
      act(() =>
        result.current.start(
          {
            ...burst([file('ok'), file('ok')]),
            movers: { look: 'blur', detail: 'fast', standingBlur: 0 },
          },
          'low',
        ),
      );
      await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
      return factory.singles.length;
    };

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'gpu');
    });

    it('are two where the model runs on Wasm and the device has the cores and the memory', async () => {
      expect(await searchOn(roomy)).toBe(2);
    });

    it('are one where the budget holds no second model', async () => {
      expect(
        await searchOn({ ...roomy, budgetBytes: DEFAULT_BUDGET_BYTES }),
      ).toBe(1);
    });

    it('are one where the model runs on WebGPU', async () => {
      Object.defineProperty(navigator, 'gpu', {
        value: { requestAdapter: async () => ({}) },
        configurable: true,
      });
      expect(await searchOn(roomy)).toBe(1);
    });
  });

  it('asks for the trails with the standing blur chosen', async () => {
    const factory = createFakeFactory(
      alignHandler(),
      stackHandler,
      moversHandler,
    );
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() =>
      result.current.start(
        {
          ...burst([file('ok'), file('ok')]),
          movers: { look: 'blur', detail: 'thorough', standingBlur: 0.04 },
        },
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.singles[0].sent[0]).toMatchObject({ detail: 'thorough' });
    expect(factory.singles[0].sent[1]).toMatchObject({
      type: 'movers-masks',
      trail: { standingBlur: 0.04 },
    });
  });

  it('asks for no trails when the movers are to be removed', async () => {
    const factory = createFakeFactory(
      alignHandler(),
      stackHandler,
      moversHandler,
    );
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() =>
      result.current.start(
        {
          ...burst([file('ok'), file('ok')]),
          movers: { look: 'remove', detail: 'thorough', fill: 'surround' },
        },
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.singles[0].sent[0]).toMatchObject({ detail: 'thorough' });
    expect(factory.singles[0].sent[1]).toMatchObject({ type: 'movers-masks' });
    expect(factory.singles[0].sent[1]).not.toHaveProperty('trail');
  });

  it("gives a skipped frame a second try with the learned keypoints from the page's own model folder", async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() =>
      result.current.start(
        burst([file('skip'), file('ok'), file('ok')]),
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(
      factory.aligners[0].sent.find(
        (message) => message.type === 'learned-reference',
      ),
    ).toMatchObject({ assetBase: `${window.location.origin}/ml` });
  });

  it('starts no movers search for a burst that does not ask', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.singles).toHaveLength(0);
  });

  it('hands the device budget and pool size to the pipeline', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const budgetBytes = 3 * DEFAULT_BUDGET_BYTES;
    const { result } = renderHook(() =>
      useExposure(factory, { poolSize: 2, budgetBytes }),
    );
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.aligners[0].sent[0]).toMatchObject({
      sizing: { budgetBytes, requestedWorkers: 2 },
    });
  });

  it('aligns to the reference photo of the burst it is given', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() =>
      result.current.start(
        { files: [file('ok'), file('ok'), file('last')], reference: 2 },
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(factory.aligners[0].sent[0]).toMatchObject({
      type: 'decode-reference',
      file: { name: 'last.jpg' },
    });
  });

  it('ends failed with the classified failure', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(2)));
    act(() =>
      result.current.start(
        burst([file('skip'), file('ok'), file('skip')]),
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('failed'));
    // The run's size and the last progress stay with the failure, for the diagnostic report.
    expect(result.current.state).toMatchObject({
      failure: { kind: 'too_few_aligned', count: 1 },
      photoCount: 3,
      quality: 'low',
      progress: {
        stage: 'aligning',
        frames: [
          { status: 'skipped' },
          { status: 'reference' },
          { status: 'skipped' },
        ],
      },
    });
  });

  it('shows the reference stage with no frames until the pipeline reports; a lone photo is refused before it does', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() => result.current.start(burst([file('ok')]), 'low'));
    expect(result.current.state).toEqual({
      status: 'running',
      progress: {
        stage: 'reference',
        done: 0,
        total: 1,
        frames: [],
        reused: [],
      },
    });
    await vi.waitFor(() => expect(result.current.state.status).toBe('failed'));
    expect(result.current.state).toMatchObject({
      failure: { kind: 'too_few_aligned', count: 1 },
    });
  });

  it('estimates what the step still needs from its pace so far, once a few photos are done', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const hanging = hangingOn('hang');
    // Each photo takes a second to align; the sixth never comes back, so the run stays on the aligning step.
    const align: FakeHandler = (request, post) => {
      if (request.type === 'align') clock += 1000;
      return hanging(request, post);
    };
    const factory = createFakeFactory(align, stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    const names = ['ok', 'ok', 'ok', 'ok', 'ok', 'hang', 'ok'];
    act(() => result.current.start(burst(names.map(file)), 'low'));
    await vi.waitFor(() =>
      expect(result.current.state).toMatchObject({
        progress: { stage: 'aligning', done: 5 },
      }),
    );
    // Four photos in four seconds since the step began; two are left.
    expect(result.current.state).toMatchObject({
      status: 'running',
      progress: { done: 5, total: 7 },
      millisecondsLeft: 2000,
    });
    vi.restoreAllMocks();
  });

  it('has no estimate before a few photos of the step are done', async () => {
    const factory = createFakeFactory(hangingOn('hang'), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() =>
      result.current.start(
        burst(['ok', 'ok', 'ok', 'hang', 'ok'].map(file)),
        'low',
      ),
    );
    await vi.waitFor(() =>
      expect(result.current.state).toMatchObject({
        progress: { stage: 'aligning', done: 3 },
      }),
    );
    // Two photos aligned since the step began: too few to trust a pace.
    expect(result.current.state).toHaveProperty('millisecondsLeft', undefined);
  });

  it('names the photo that could not be decoded', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() =>
      result.current.start(burst([file('ok'), file('bad'), file('ok')]), 'low'),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('failed'));
    expect(result.current.state).toMatchObject({
      failure: { kind: 'decode_failed', name: 'bad.jpg' },
    });
  });

  it('starts with the workers and concurrency of the latest render', async () => {
    const first = createFakeFactory(alignHandler(), stackHandler);
    const second = createFakeFactory(alignHandler(), stackHandler);
    const { result, rerender } = renderHook(
      (props: { factory: FakeFactory; poolSize: number }) =>
        useExposure(props.factory, device(props.poolSize)),
      { initialProps: { factory: first, poolSize: 1 } },
    );
    rerender({ factory: second, poolSize: 4 });
    act(() =>
      result.current.start(
        burst([file('ok'), file('ok'), file('ok'), file('ok')]),
        'low',
      ),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(first.stacks).toHaveLength(0);
    // A pool of 4, capped by the three frames to align.
    expect(second.aligners).toHaveLength(3);
  });

  it('reset during a run aborts it, stops the workers and goes back to idle', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    act(() => result.current.reset());
    expect(result.current.state.status).toBe('idle');
    await vi.waitFor(() => expect(factory.stacks[0].terminated).toBe(true));
    // The abandoned run's rejection must not flip the state afterwards.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(result.current.state.status).toBe('idle');
  });

  it('reset after a result disposes it', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    act(() => result.current.reset());
    expect(result.current.state.status).toBe('idle');
    expect(factory.stacks[0].terminated).toBe(true);
  });

  it('starting again aborts the earlier run and its workers', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result } = renderHook(() => useExposure(factory, device(1)));
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    act(() =>
      result.current.start(burst([file('ok'), file('ok'), file('ok')]), 'low'),
    );
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toMatchObject({ result: { totalCount: 3 } });
    expect(factory.stacks[0].terminated).toBe(true);
    expect(factory.stacks[1].terminated).toBe(false);
  });

  it('unmounting disposes the run', async () => {
    const factory = createFakeFactory(alignHandler(), stackHandler);
    const { result, unmount } = renderHook(() =>
      useExposure(factory, device(1)),
    );
    act(() => result.current.start(burst([file('ok'), file('ok')]), 'low'));
    await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
    unmount();
    expect(factory.stacks[0].terminated).toBe(true);
  });

  describe('what a run works out about the photos', () => {
    const photos = [file('ok'), file('ok'), file('ok')];
    const sent = (port: { sent: { type: string }[] }) =>
      port.sent.map((message) => message.type);
    const runTwice = async (
      between: (controller: ReturnType<typeof useExposure>) => void,
      second: Burst = burst(photos),
    ) => {
      const factory = createFakeFactory(
        alignHandler(),
        stackHandler,
        moversHandler,
      );
      const { result } = renderHook(() => useExposure(factory, device(1)));
      act(() =>
        result.current.start(
          {
            ...burst(photos),
            movers: { look: 'blur', detail: 'fast', standingBlur: 0 },
          },
          'low',
        ),
      );
      await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
      act(() => between(result.current));
      const reports: unknown[] = [];
      act(() => result.current.start(second, 'low'));
      reports.push(result.current.state);
      await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
      return { factory, firstReport: reports[0] };
    };

    it('is taken over by the next run of the same photos, which matches nothing again and says so from its first report', async () => {
      const { factory, firstReport } = await runTwice((controller) =>
        controller.reset(),
      );
      const secondAligner = factory.aligners.at(-1);
      if (!secondAligner) throw new Error('no aligner');
      expect(sent(secondAligner)).not.toContain('align');
      expect(sent(secondAligner)).toContain('warp-rows');
      expect(firstReport).toMatchObject({
        status: 'running',
        progress: { reused: ['aligning'] },
      });
    });

    it('keeps the movers too, so a new standing blur only draws the trails again', async () => {
      const { factory } = await runTwice((controller) => controller.reset(), {
        ...burst(photos),
        movers: { look: 'blur', detail: 'fast', standingBlur: 0.04 },
      });
      expect(factory.singles).toHaveLength(2);
      expect(factory.singles[1].sent[0]).toMatchObject({
        type: 'movers-trail',
        trail: { standingBlur: 0.04 },
      });
    });

    it('is forgotten when asked, so the next run aligns again', async () => {
      const { factory, firstReport } = await runTwice((controller) => {
        controller.reset();
        controller.forget();
      });
      const secondAligner = factory.aligners.at(-1);
      if (!secondAligner) throw new Error('no aligner');
      expect(sent(secondAligner)).toContain('align');
      expect(firstReport).toMatchObject({ progress: { reused: [] } });
    });
  });
});
