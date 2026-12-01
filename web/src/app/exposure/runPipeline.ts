import {
  DEFAULT_BUDGET_BYTES,
  qualityLongEdge,
  stripRanges,
  type OutputQuality,
} from '../vision/pipeline/budget';
import { blurredFrames } from '../vision/pipeline/blurred';
import {
  defaultCompositeParams,
  trailCompositeParams,
} from '../vision/stack/compositeParams';
import type { SmearSum } from '../vision/effects/smear';
import type { TrailSettings } from '../vision/pipeline/trail';
import type { WarpKernel } from '../vision/warp/warp';
import type { DetectionDetail } from '../vision/effects/tiles';
import type { SingleWorkerResponse } from '../vision/pipeline/singleProtocol';
import type {
  AlignWorkerResponse,
  StackProgress,
  StackWorkerResponse,
} from '../vision/pipeline/protocol';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  CompositeParams,
  FrameReport,
  Homography,
  RgbaImage,
  RowRange,
  Size,
} from '../vision/types';
import { PipelineError, toPipelineFailure } from './failure';
import { request, type WorkerFactory, type WorkerPort } from './workerPort';

export type PipelineStage =
  'reference' | 'aligning' | 'movers' | 'trails' | 'stacking' | 'compositing';

export interface PipelineProgress {
  readonly stage: PipelineStage;
  readonly done: number;
  readonly total: number;
  readonly frames: readonly FrameReport[];
}

interface PipelineOptions {
  readonly quality: OutputQuality;
  /** Align workers the device could run at once; the budget may allow fewer. The stack worker is always one more. */
  readonly poolSize: number;
  readonly budgetBytes?: number;
  /** When set, a frame the corner-based alignment skipped gets a second try with learned keypoints (a 2.6 MB network read from this folder, only then). */
  readonly learned?: {
    /** Absolute URL of the folder the network's weights are served from. */
    readonly assetBase: string;
  };
  /** When set, what moves between the shots (people, vehicles, animals) is found in every frame and left out of the background. */
  readonly movers?: {
    /** Absolute URL of the folder the model and the Wasm runtime are served from. */
    readonly assetBase: string;
    readonly detail: DetectionDetail;
    /** A few frames get their movers smeared along the way they went, and the long exposure shows those trails instead of ghost copies. */
    readonly trail: TrailSettings;
  };
}

export interface PipelineInput {
  readonly files: readonly Blob[];
  /** The index of the file every other one is aligned to. */
  readonly reference: number;
  /** One per file, for error messages. */
  readonly names: readonly string[];
  readonly options: PipelineOptions;
  readonly workers: WorkerFactory;
  readonly onProgress: (progress: PipelineProgress) => void;
  readonly signal?: AbortSignal;
}

/** The finished stack: renders live in its worker until disposed. */
export interface ExposureResult {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly FrameReport[];
  readonly alignedCount: number;
  readonly totalCount: number;
  /** The long exposure shows the movers as trails along their paths, so the trail slider belongs in the panel and the ghosts open at full. */
  readonly trailedMovers: boolean;
  /** The picture at the params the result opens with, rendered before the run resolves, so the result screen never shows an empty canvas. */
  readonly opening: {
    readonly params: CompositeParams;
    readonly image: RgbaImage;
  };
  render(params: CompositeParams): Promise<RgbaImage>;
  renderReference(): Promise<RgbaImage>;
  dispose(): void;
}

/** The smeared movers of the sampled frames, added up. */
interface TrailSum {
  readonly sum: SmearSum;
  readonly frames: number;
}

type ReferenceDecoded = Extract<
  AlignWorkerResponse,
  { type: 'reference-decoded' }
>;
type Cropped = Extract<StackWorkerResponse, { type: 'cropped' }>;
type Rendered = Extract<StackWorkerResponse, { type: 'rendered' }>;

/** The reference's own transform; a function so every item gets an array of its own. */
const IDENTITY = (): Homography => Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);

function pendingReport(index: number): FrameReport {
  return { index, status: 'pending', matches: 0, inliers: 0 };
}

/** Runs `task` on every item, each port taking the next item as soon as it is free; resolves when all are done. */
async function onPool<Item>(
  ports: readonly WorkerPort[],
  items: readonly Item[],
  task: (port: WorkerPort, item: Item) => Promise<void>,
): Promise<void> {
  let next = 0;
  const drain = async (port: WorkerPort) => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(port, item);
    }
  };
  await Promise.all(ports.map(drain));
}

export function countAligned(frames: readonly FrameReport[]): number {
  return frames.filter(
    (frame) => frame.status === 'aligned' || frame.status === 'reference',
  ).length;
}

export async function runPipeline(
  input: PipelineInput,
): Promise<ExposureResult> {
  const { files, reference, names, options, workers, onProgress, signal } =
    input;
  const total = files.length;
  if (total < 2)
    throw new PipelineError({ kind: 'too_few_aligned', count: total });
  if (reference < 0 || reference >= total)
    throw new RangeError(`No photo ${reference} among ${total} to align to.`);

  const frames = files.map((_, index) => pendingReport(index));
  // The transform of every frame that aligned, by burst index: a strip warps with it again.
  const homographies = new Map<number, Homography>();
  // The sampling kernel each aligned frame was warped with, by burst index: a strip is warped with the same one.
  const kernels = new Map<number, WarpKernel>();
  // How crisp the reference and every aligned frame are, by burst index: the blurred ones are dropped before the crop.
  const sharpnessByFrame = new Map<number, number>();
  const emit = (stage: PipelineStage, done: number, outOf: number) =>
    onProgress({ stage, done, total: outOf, frames: [...frames] });
  let lastId = 0;
  const nextId = () => {
    lastId += 1;
    return lastId;
  };

  // One worker decodes the reference; how many more join depends on the photo's size and the budget.
  const aligners: WorkerPort[] = [workers.createAlignWorker()];
  const stack = workers.createStackWorker();
  const terminateAligners = () => aligners.forEach((port) => port.terminate());
  const terminateAll = () => {
    terminateAligners();
    stack.terminate();
  };
  signal?.addEventListener('abort', terminateAll);

  const decodeReference = async (index: number): Promise<ReferenceDecoded> => {
    const response = await request<AlignWorkerResponse>(
      aligners[0],
      {
        type: 'decode-reference',
        id: nextId(),
        file: files[index],
        sizing: {
          frameCount: total,
          budgetBytes: options.budgetBytes ?? DEFAULT_BUDGET_BYTES,
          maxLongEdge: qualityLongEdge(options.quality),
          requestedWorkers: options.poolSize,
        },
      },
      { signal },
    );
    if (response.type === 'unreadable') {
      throw new PipelineError({ kind: 'decode_failed', name: names[index] });
    }
    if (response.type !== 'reference-decoded') {
      throw new Error(
        `Unexpected ${response.type} while decoding the reference.`,
      );
    }
    return response;
  };

  const alignOne = async (
    port: WorkerPort,
    index: number,
    target: Size,
    type: 'align' | 'align-learned' = 'align',
  ): Promise<FrameReport> => {
    const response = await request<AlignWorkerResponse>(
      port,
      { type, id: nextId(), file: files[index], target },
      { signal },
    );
    if (response.type === 'unreadable')
      return { index, status: 'unreadable', matches: 0, inliers: 0 };
    if (response.type === 'skipped') {
      return {
        index,
        status: 'skipped',
        matches: response.matches,
        inliers: response.inliers,
      };
    }
    if (response.type !== 'aligned')
      throw new Error(`Unexpected ${response.type} while aligning.`);
    homographies.set(index, response.homography);
    kernels.set(index, response.kernel);
    sharpnessByFrame.set(index, response.sharpness);
    await request(
      stack,
      { type: 'add-frame', id: nextId(), index, frame: response.frame },
      { transfer: transferablesOf(response.frame), signal },
    );
    return {
      index,
      status: 'aligned',
      matches: response.matches,
      inliers: response.inliers,
    };
  };

  // A second try, with learned keypoints, for every frame the corner-based alignment skipped; one worker, since the network is slow.
  // Failing to load or run it leaves those frames skipped, as they were: this is a second chance, not a new way to fail.
  const retryWithLearning = async (assetBase: string, target: Size) => {
    const skippedFrames = frames.filter((frame) => frame.status === 'skipped');
    if (skippedFrames.length === 0) return;
    try {
      const [port] = aligners;
      const prepared = await request<AlignWorkerResponse>(
        port,
        {
          type: 'learned-reference',
          id: nextId(),
          file: files[reference],
          target,
          assetBase,
        },
        { signal },
      );
      if (prepared.type !== 'learned-reference-set') return;
      for (const { index } of skippedFrames) {
        frames[index] = await alignOne(port, index, target, 'align-learned');
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  };

  // A strip after the first: every aligned frame is decoded and warped again, only those rows, and handed to the stack worker.
  const warpStrip = (target: Size, rows: RowRange, onDone: () => void) =>
    onPool(aligners, [...homographies], async (port, [index, homography]) => {
      const response = await request<AlignWorkerResponse>(
        port,
        {
          type: 'warp-rows',
          id: nextId(),
          file: files[index],
          target,
          homography,
          kernel: kernels.get(index) as WarpKernel,
          rows,
        },
        { signal },
      );
      if (response.type === 'unreadable')
        throw new PipelineError({ kind: 'decode_failed', name: names[index] });
      if (response.type !== 'warped-rows')
        throw new Error(`Unexpected ${response.type} while warping a strip.`);
      await request(
        stack,
        { type: 'add-rows', id: nextId(), index, frame: response.frame, rows },
        { transfer: transferablesOf(response.frame), signal },
      );
      onDone();
    });

  // The reference counts as a frame of its own, with the identity as its transform.
  const findMovers = async (
    movers: NonNullable<PipelineOptions['movers']>,
    working: Size,
  ) => {
    const finder = workers.createSingleWorker();
    // An abort rejects the request in flight, so the finally block also stops the finder on a cancel.
    try {
      const keys = ['reference' as const, ...homographies.keys()];
      const masks = await request<
        Extract<SingleWorkerResponse, { type: 'movers-masked' }>
      >(
        finder,
        {
          type: 'movers-masks',
          id: nextId(),
          items: keys.map((key) => ({
            file: files[key === 'reference' ? reference : key],
            homography:
              key === 'reference'
                ? IDENTITY()
                : (homographies.get(key) as Homography),
          })),
          working,
          assetBase: movers.assetBase,
          detail: movers.detail,
          ...(movers.trail && { trail: movers.trail }),
        },
        {
          signal,
          onProgress: (message) => {
            const { phase, done, total } = message as Extract<
              SingleWorkerResponse,
              { type: 'movers-progress' }
            >;
            emit(phase === 'search' ? 'movers' : 'trails', done, total);
          },
        },
      );
      for (const [position, key] of keys.entries()) {
        const mask = masks.masks[position];
        await request(
          stack,
          { type: 'add-mask', id: nextId(), index: key, mask },
          { transfer: transferablesOf({ mask }), signal },
        );
      }
      return masks.trail;
    } finally {
      finder.terminate();
    }
  };

  try {
    emit('reference', 0, 1);
    const decoded = await decodeReference(reference);
    const working: Size = {
      width: decoded.image.width,
      height: decoded.image.height,
    };
    const poolSize = Math.max(1, Math.min(decoded.alignWorkers, total - 1));
    while (aligners.length < poolSize)
      aligners.push(workers.createAlignWorker());
    frames[reference] = {
      index: reference,
      status: 'reference',
      matches: 0,
      inliers: 0,
    };
    sharpnessByFrame.set(reference, decoded.sharpness);
    await Promise.all([
      request(
        stack,
        {
          type: 'add-reference',
          id: nextId(),
          image: decoded.image,
          stripRows: decoded.stripRows,
        },
        { transfer: transferablesOf({ image: decoded.image }), signal },
      ),
      ...aligners.map((port) =>
        request(
          port,
          { type: 'set-reference', id: nextId(), features: decoded.features },
          { signal },
        ),
      ),
    ]);

    const order = frames
      .map((frame) => frame.index)
      .filter((index) => index !== reference);
    // The reference counts as the first photo in place, so the count reads in the photos the user picked.
    let done = 1;
    emit('aligning', done, total);
    await onPool(aligners, order, async (port, index) => {
      frames[index] = await alignOne(port, index, working);
      done += 1;
      emit('aligning', done, total);
    });

    if (options.learned)
      await retryWithLearning(options.learned.assetBase, working);

    for (const index of blurredFrames(sharpnessByFrame, reference)) {
      await request(
        stack,
        { type: 'drop-frame', id: nextId(), index },
        { signal },
      );
      homographies.delete(index);
      kernels.delete(index);
      frames[index] = { ...frames[index], status: 'blurred' };
    }

    const alignedCount = countAligned(frames);
    if (alignedCount < 2)
      throw new PipelineError({ kind: 'too_few_aligned', count: alignedCount });

    let trail: TrailSum | undefined;
    if (options.movers) {
      emit('movers', 0, alignedCount);
      trail = await findMovers(options.movers, working);
    }

    const summary = await request<Cropped>(
      stack,
      { type: 'crop', id: nextId() },
      { signal },
    );
    const strips = stripRanges(summary.rect, decoded.stripRows);
    // Progress in units: stacking each strip is one, and so is warping one frame again for each strip after the first.
    const units = strips.length * (1 + homographies.size) - homographies.size;
    let unitsDone = 0;
    const emitStacking = (fraction = 0) =>
      emit('stacking', Math.round(((unitsDone + fraction) / units) * 100), 100);
    emitStacking();
    for (const [position, rows] of strips.entries()) {
      if (position > 0)
        await warpStrip(working, rows, () => {
          unitsDone += 1;
          emitStacking();
        });
      // Every row the last strip needs is in the stack worker now; freeing the pool before stacking lowers the peak.
      if (position === strips.length - 1) terminateAligners();
      await request(
        stack,
        { type: 'stack-rows', id: nextId(), rows },
        {
          signal,
          onProgress: (message) =>
            emitStacking((message as StackProgress).fraction),
        },
      );
      unitsDone += 1;
    }
    // After the last strip, when the plain mean is stacked: the render draws the trails over it.
    if (trail)
      await request(
        stack,
        { type: 'set-trail', id: nextId(), ...trail },
        { transfer: transferablesOf(trail), signal },
      );
    emit('compositing', 0, 1);
    const defaults = defaultCompositeParams({
      frameCount: alignedCount,
      longEdge: Math.max(summary.rect.width, summary.rect.height),
    });
    const openingParams = trail ? trailCompositeParams(defaults) : defaults;
    // The slowest render of all: the first also smooths a noisy stack and fills the movers' holes.
    const opening = await request<Rendered>(
      stack,
      { type: 'render', id: nextId(), params: openingParams },
      { signal },
    );

    return {
      width: summary.rect.width,
      height: summary.rect.height,
      frames,
      alignedCount,
      totalCount: total,
      trailedMovers: trail !== undefined,
      opening: { params: openingParams, image: opening.image },
      render: (params) =>
        request<Rendered>(stack, { type: 'render', id: nextId(), params }).then(
          (rendered) => rendered.image,
        ),
      renderReference: () =>
        request<Rendered>(stack, {
          type: 'render-reference',
          id: nextId(),
        }).then((rendered) => rendered.image),
      dispose: () => {
        signal?.removeEventListener('abort', terminateAll);
        stack.terminate();
      },
    };
  } catch (error) {
    terminateAll();
    throw new PipelineError(toPipelineFailure(error));
  }
}
