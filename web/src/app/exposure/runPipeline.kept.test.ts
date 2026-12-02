import { describe, expect, it, vi } from 'vitest';

import { emptySmearSum } from '../vision/effects/smear';
import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import {
  transferablesOf,
  type WorkerMessage,
} from '../vision/pipeline/protocol';
import { PipelineError } from './failure';
import {
  createFakeFactory,
  rgba,
  fakeSearch,
  type FakeHandler,
} from './fakeWorkers.test-support';
import type { KeptWork } from './keptWork';
import { runPipeline, type PipelineProgress } from './runPipeline';

const WORKING = { width: 8, height: 6 };
const SHIFT = Float64Array.from([1, 0, 0.5, 0, 1, 0, 0, 0, 1]);
const SOFT = { b: 1 / 3, c: 1 / 3 };
// What the homography left, which a kept placement must carry to warp the frame exactly as it was aligned.
const MESH = {
  columns: 1,
  rows: 1,
  dx: Float32Array.of(0.25),
  dy: Float32Array.of(-0.5),
};
const TRAIL = { sum: emptySmearSum(WORKING), frames: 2 };
const movers = (detail: 'fast' | 'thorough', standingBlur = 0) => ({
  assetBase: 'https://example.test/ml',
  detail,
  finders: 1,
  trail: { standingBlur },
});

/** Reads each file's text as its verdict: `blur` and `soft` align but are soft, `gone` can no longer be read, anything else aligns sharp. */
// Sharper than the reference by default; `soft` is blurred only beside a sharp reference, `blur` beside anything.
const SHARPNESS: Record<string, number> = { blur: 0.01, soft: 0.2 };

const align: FakeHandler = async (request) => {
  const { id } = request;
  const frame = () => ({
    image: rgba(WORKING.width, WORKING.height, 1),
    coverage: new Uint8Array(48).fill(1),
  });
  if (request.type === 'decode-reference') {
    const sharpness = SHARPNESS[await (request.file as Blob).text()] ?? 0.4;
    return {
      response: {
        type: 'reference-decoded',
        id,
        image: rgba(WORKING.width, WORKING.height, 9),
        source: { width: 80, height: 60 },
        alignWorkers: 1,
        stripRows: WORKING.height,
        passes: 1,
        features: {
          ...WORKING,
          keypoints: [],
          descriptors: new Uint32Array(0),
        },
        sharpness,
      },
      transfer: [],
    };
  }
  if (request.type === 'set-reference')
    return { response: { type: 'reference-set', id }, transfer: [] };
  const verdict = await (request.file as Blob).text();
  if (request.type === 'warp-rows')
    return {
      response:
        verdict === 'gone'
          ? { type: 'unreadable', id }
          : { type: 'warped-rows', id, frame: frame() },
      transfer: [],
    };
  return {
    response: {
      type: 'aligned',
      id,
      frame: frame(),
      homography: SHIFT,
      mesh: MESH,
      kernel: SOFT,
      matches: 120,
      inliers: 90,
      sharpness: SHARPNESS[verdict] ?? 0.4,
      agreement: 0.6,
    },
    transfer: [],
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
        rect: { x: 0, y: 0, ...WORKING },
        frameCount: 3,
      },
      transfer: [],
    };
  if (request.type === 'stack-rows')
    return { response: { type: 'stacked', id, unseen: 0 }, transfer: [] };
  return { response: { type: 'added', id }, transfer: [] };
};

const masksFor = (request: Record<string, unknown>) =>
  (request.items as unknown[]).map(() => ({
    width: 2,
    height: 2,
    data: new Uint8Array(4).fill(255),
  }));

const answer = (request: Record<string, unknown> & { id: number }) => ({
  response: (request.type === 'movers-trail'
    ? { type: 'movers-trailed', id: request.id, trail: TRAIL }
    : {
        type: 'movers-masked',
        id: request.id,
        masks: masksFor(request),
        standing: masksFor(request),
        shadows: masksFor(request),
        trail: TRAIL,
      }) as unknown as WorkerMessage,
  transfer: [],
});

const single: FakeHandler = (request, post) => {
  if (request.type === 'movers-search') return fakeSearch(request, post);
  if (request.type === 'movers-trail')
    post({
      type: 'movers-progress',
      id: request.id,
      phase: 'trail',
      done: 1,
      total: 2,
    } as WorkerMessage);
  return answer(request);
};

const named = (names: string[]) =>
  names.map((name) => Object.assign(new Blob([name]), { name }));
const FILES = named(['a', 'b', 'c']);

function start(
  options: Record<string, unknown> = {},
  kept: KeptWork = {},
  files = FILES,
) {
  const workers = createFakeFactory(align, stack, single);
  const progress: PipelineProgress[] = [];
  const onKeep = vi.fn<(work: KeptWork) => void>();
  const result = runPipeline({
    files,
    reference: 1,
    names: files.map((each) => each.name),
    options: { quality: 'low', poolSize: 1, ...options },
    onProgress: (update) => progress.push(update),
    workers,
    kept,
    onKeep,
  });
  return { workers, progress, result, onKeep };
}

/** What a first run with `options` kept, in full. */
async function keptBy(options: Record<string, unknown> = {}, files = FILES) {
  const first = start(options, {}, files);
  await first.result;
  return first.onKeep.mock.lastCall?.[0] ?? {};
}

const typesSent = (port: { sent: { type: string }[] }) =>
  port.sent.map((message) => message.type);

describe('runPipeline, keeping what it worked out', () => {
  it('keeps the photos, the reference, the sizing, every verdict and how each stacked frame was placed', async () => {
    const { onKeep, result } = start();
    await result;
    expect(onKeep).toHaveBeenCalledOnce();
    const [{ alignment }] = onKeep.mock.calls[0];
    expect(alignment).toMatchObject({
      files: FILES,
      reference: 1,
      sizing: {
        frameCount: 3,
        maxLongEdge: 1024,
        requestedWorkers: 1,
        budgetBytes: DEFAULT_BUDGET_BYTES,
      },
    });
    expect(alignment?.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'reference',
      'aligned',
    ]);
    expect([...(alignment?.placements ?? [])]).toEqual([
      [0, { homography: SHIFT, mesh: MESH, kernel: SOFT }],
      [2, { homography: SHIFT, mesh: MESH, kernel: SOFT }],
    ]);
  });

  it('keeps a blurred frame as blurred, and no placement for it', async () => {
    const { alignment } = await keptBy({}, named(['a', 'b', 'blur']));
    expect(alignment?.frames[2].status).toBe('blurred');
    expect([...(alignment?.placements.keys() ?? [])]).toEqual([0]);
  });

  it('judges the blurred frames against the reference too', async () => {
    // Without the reference's 0.4, the lower median of 0.2 and 0.4 is 0.2, and nothing would be blurred.
    const { alignment } = await keptBy({}, named(['a', 'b', 'soft']));
    expect(alignment?.frames[2].status).toBe('blurred');
    // A blurry reference lowers the bar: the same soft frame beside it stays.
    const beside = await keptBy({}, named(['a', 'blur', 'soft']));
    expect(beside.alignment?.frames[2].status).toBe('aligned');
  });

  it('keeps the movers it found beside the alignment they were found with', async () => {
    const { onKeep, result } = start({ movers: movers('fast') });
    await result;
    expect(onKeep).toHaveBeenCalledTimes(2);
    const [{ alignment: first }] = onKeep.mock.calls[0];
    const [last] = onKeep.mock.calls[1];
    expect(last.alignment).toBe(first);
    expect(last.movers).toMatchObject({ detail: 'fast' });
    expect(last.movers?.moving).toHaveLength(3);
    expect(last.movers?.standing).toHaveLength(3);
    expect(last.movers?.shadows).toHaveLength(3);
  });

  it('keeps no masks beyond their share of the budget', async () => {
    // Nine masks of four bytes: 36 bytes, over a quarter of 143.
    const { onKeep, result } = start({
      movers: movers('fast'),
      budgetBytes: 143,
    });
    await result;
    expect(onKeep).toHaveBeenCalledOnce();
    expect(onKeep.mock.calls[0][0].movers).toBeUndefined();
    const fits = start({ movers: movers('fast'), budgetBytes: 144 });
    await fits.result;
    expect(fits.onKeep).toHaveBeenCalledTimes(2);
  });
});

describe('runPipeline, taking kept work over', () => {
  it('matches nothing again: every kept frame is warped whole with its own transform, mesh and kernel, then stacked', async () => {
    const kept = await keptBy();
    const { workers, result } = start({}, kept);
    await result;
    const aligner = workers.aligners[0];
    expect(typesSent(aligner)).not.toContain('align');
    const warps = aligner.sent.filter(
      (message) => message.type === 'warp-rows',
    );
    expect(warps.map((message) => message.file)).toEqual([FILES[0], FILES[2]]);
    expect(warps[0]).toMatchObject({
      target: WORKING,
      homography: SHIFT,
      mesh: MESH,
      kernel: SOFT,
      rows: { start: 0, end: WORKING.height },
    });
    const added = workers.stacks[0].sent.filter(
      (message) => message.type === 'add-frame',
    );
    expect(added.map((message) => message.index)).toEqual([0, 2]);
    // Moved, not copied: the frames are the bulk of the peak.
    const stackPort = workers.stacks[0];
    stackPort.sent.forEach((message, position) => {
      if (message.type === 'add-frame')
        expect(stackPort.transfers[position]).toEqual(
          transferablesOf(message.frame as object),
        );
    });
    expect(
      stackPort.transfers.filter((transfer) => transfer.length > 0).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('shows the kept verdicts and the reused step from its first report on, and counts the photos placed', async () => {
    const files = named(['a', 'b', 'blur']);
    const kept = await keptBy({}, files);
    const { progress, result } = start({}, kept, files);
    const exposure = await result;
    expect(progress[0]).toMatchObject({
      stage: 'reference',
      reused: ['aligning'],
    });
    expect(progress[0].frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'reference',
      'blurred',
    ]);
    expect(progress.every((update) => update.reused.length === 1)).toBe(true);
    expect(progress.some((update) => update.stage === 'aligning')).toBe(false);
    const placing = progress.filter((update) => update.stage === 'placing');
    expect(placing.map((update) => [update.done, update.total])).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(exposure.alignedCount).toBe(2);
    expect(exposure.frames.map((frame) => frame.status)).toEqual([
      'aligned',
      'reference',
      'blurred',
    ]);
  });

  it('keeps nothing new when it took the alignment over and looks for no movers', async () => {
    const { onKeep, result } = start({}, await keptBy());
    await result;
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('aligns again, and keeps that alignment alone, when the output size changes', async () => {
    const kept = await keptBy({ movers: movers('fast') });
    const { workers, onKeep, result } = start(
      { quality: 'high', movers: movers('fast') },
      kept,
    );
    await result;
    expect(typesSent(workers.aligners[0])).toContain('align');
    expect(typesSent(workers.singles[0])).toEqual([
      'movers-search',
      'movers-masks',
    ]);
    const [work] = onKeep.mock.calls[0];
    expect(Object.keys(work)).toEqual(['alignment']);
    expect(work.alignment?.sizing.maxLongEdge).toBe(2400);
  });

  it('names the photo that can no longer be read', async () => {
    const files = named(['gone', 'b', 'c']);
    const kept = await keptBy({}, files);
    const { result } = start({}, kept, files);
    await expect(result).rejects.toSatisfy(
      (error) =>
        error instanceof PipelineError &&
        error.failure.kind === 'decode_failed' &&
        error.failure.name === 'gone',
    );
  });

  it('draws only the trails again from the kept masks, and gives the stack those masks', async () => {
    const kept = await keptBy({ movers: movers('fast') });
    const { workers, progress, onKeep, result } = start(
      { movers: movers('fast', 0.04) },
      kept,
    );
    await result;
    const [asked] = workers.singles[0].sent;
    expect(asked).toMatchObject({
      type: 'movers-trail',
      working: WORKING,
      masks: kept.movers?.moving,
      standing: kept.movers?.standing,
      trail: { standingBlur: 0.04 },
    });
    expect((asked.items as { file: Blob }[]).map((item) => item.file)).toEqual([
      FILES[1],
      FILES[0],
      FILES[2],
    ]);
    const masks = workers.stacks[0].sent.filter(
      (message) => message.type === 'add-mask',
    );
    expect(masks.map((message) => message.mask)).toEqual(kept.movers?.moving);
    expect(masks.map((message) => message.index)).toEqual(['reference', 0, 2]);
    expect(progress[0].reused).toEqual(['aligning', 'movers']);
    expect(progress.some((update) => update.stage === 'movers')).toBe(false);
    expect(
      progress
        .filter((update) => update.stage === 'trails')
        .map((update) => [update.done, update.total]),
    ).toEqual([[1, 2]]);
    expect(onKeep).not.toHaveBeenCalled();
    expect(workers.stacks[0].sent).toContainEqual(
      expect.objectContaining({ type: 'set-trail', frames: TRAIL.frames }),
    );
  });

  it('removes the movers again from the kept masks without a model, their shadows with them', async () => {
    const kept = await keptBy({ movers: movers('fast') });
    const { workers, progress, onKeep, result } = start(
      { movers: { ...movers('fast'), trail: undefined } },
      kept,
    );
    await result;
    expect(workers.singles).toHaveLength(0);
    const masks = workers.stacks[0].sent.filter(
      (message) => message.type === 'add-mask',
    );
    expect(masks.map((message) => message.index)).toEqual(['reference', 0, 2]);
    expect(masks.map((message) => message.mask)).toEqual(
      kept.movers?.moving.map((moving) => ({ ...moving })),
    );
    expect(progress[0].reused).toEqual(['aligning', 'movers']);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('searches again for another detail, and keeps the new masks beside the alignment it took over', async () => {
    const kept = await keptBy({ movers: movers('fast') });
    const { workers, progress, onKeep, result } = start(
      { movers: movers('thorough') },
      kept,
    );
    await result;
    expect(typesSent(workers.singles[0])).toEqual([
      'movers-search',
      'movers-masks',
    ]);
    expect(progress[0].reused).toEqual(['aligning']);
    expect(onKeep).toHaveBeenCalledOnce();
    const [work] = onKeep.mock.calls[0];
    expect(work.alignment).toBe(kept.alignment);
    expect(work.movers?.detail).toBe('thorough');
  });
});
