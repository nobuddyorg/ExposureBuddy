import {
  DEFAULT_BUDGET_BYTES,
  qualityLongEdge,
  type OutputQuality,
} from '../vision/pipeline/budget';
import {
  defaultCompositeParams,
  openingCompositeParams,
} from '../vision/stack/compositeParams';
import type {
  StackWorkerResponse,
  WorkingSizing,
} from '../vision/pipeline/protocol';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  CompositeParams,
  FrameReport,
  RgbaImage,
  Size,
} from '../vision/types';
import {
  alignBurst,
  decodeReference,
  placeKept,
  type AlignmentRun,
} from './burstAlignment';
import { fillLearned, SURROUND_FILL, type UnseenFill } from './burstFill';
import { findBurstMovers, type MoversOptions } from './burstMovers';
import { stackBurst } from './burstStack';
import {
  PipelineError,
  toPipelineFailure,
  type PipelineFailure,
} from './failure';
import {
  reusableFor,
  reusedSteps,
  type KeptWork,
  type ReusedStep,
} from './keptWork';
import { request, type WorkerFactory, type WorkerPort } from './workerPort';

export type PipelineStage =
  | 'reference'
  | 'aligning'
  | 'placing'
  | 'movers'
  | 'trails'
  | 'stacking'
  | 'fill-model'
  | 'filling'
  | 'compositing';

export interface PipelineProgress {
  readonly stage: PipelineStage;
  readonly done: number;
  readonly total: number;
  readonly frames: readonly FrameReport[];
  /** The steps this run took from an earlier one, the same in every report of the run. */
  readonly reused: readonly ReusedStep[];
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
  /** When set, what moves between the shots (people, vehicles, animals) is found in every frame and left out of the background; without trails, the picture opens on that background alone. */
  readonly movers?: MoversOptions;
  /** When set, what no photo showed is invented by the learned inpainting model (52.8 MB read from this folder, only then) instead of filled from its surroundings. */
  readonly learnedFill?: {
    /** Absolute URL of the folder the model and the Wasm runtime are served from. */
    readonly assetBase: string;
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
  /** What earlier runs worked out; whatever still holds for this run is taken over instead of done again. */
  readonly kept?: KeptWork;
  /** Gets what this run worked out that a later run could take over, each time there is more of it. */
  readonly onKeep?: (work: KeptWork) => void;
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
  /** The share (0–1) of the picture where every frame showed a mover, so no frame showed the scene. */
  readonly unseenShare: number;
  /** How that share was filled; with the learned model, where it invented the picture. */
  readonly fill: UnseenFill;
  /** The picture at the params the result opens with, rendered before the run resolves, so the result screen never shows an empty canvas. */
  readonly opening: {
    readonly params: CompositeParams;
    readonly image: RgbaImage;
  };
  render(params: CompositeParams): Promise<RgbaImage>;
  renderReference(): Promise<RgbaImage>;
  dispose(): void;
}

type Rendered = Extract<StackWorkerResponse, { type: 'rendered' }>;

function pendingReport(index: number): FrameReport {
  return { index, status: 'pending', matches: 0, inliers: 0 };
}

export function countAligned(frames: readonly FrameReport[]): number {
  return frames.filter(
    (frame) => frame.status === 'aligned' || frame.status === 'reference',
  ).length;
}

/** Why the reference is left alone: no other photo could be read, or none lined up with it. */
function nothingToStack(run: AlignmentRun): PipelineFailure {
  const { frames, names, reference } = run;
  const others = frames.filter((frame) => frame.index !== reference);
  return others.every((frame) => frame.status === 'unreadable')
    ? { kind: 'decode_failed', name: names[others[0].index] }
    : { kind: 'too_few_aligned', count: 1 };
}

export async function runPipeline(
  input: PipelineInput,
): Promise<ExposureResult> {
  const { files, reference, names, options, workers, onProgress, signal } =
    input;
  const budgetBytes = options.budgetBytes ?? DEFAULT_BUDGET_BYTES;
  const total = files.length;
  if (total < 2)
    throw new PipelineError({ kind: 'too_few_aligned', count: total });
  if (reference < 0 || reference >= total)
    throw new RangeError(`No photo ${reference} among ${total} to align to.`);

  const sizing: WorkingSizing = {
    frameCount: total,
    budgetBytes,
    maxLongEdge: qualityLongEdge(options.quality),
    requestedWorkers: options.poolSize,
  };
  const reusable = reusableFor(input.kept ?? {}, {
    files,
    reference,
    sizing,
    detail: options.movers?.detail,
  });
  const reused = reusedSteps(reusable);
  // Kept verdicts show from the first report on: those photos are already done.
  const frames = reusable.alignment
    ? [...reusable.alignment.frames]
    : files.map((_, index) => pendingReport(index));
  const emit = (stage: PipelineStage, done: number, outOf: number) =>
    onProgress({ stage, done, total: outOf, frames: [...frames], reused });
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

  const alignment: AlignmentRun = {
    files,
    names,
    reference,
    frames,
    aligners,
    stack,
    signal,
    nextId,
    emit,
  };

  try {
    emit('reference', 0, 1);
    const decoded = await decodeReference(alignment, sizing);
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
          {
            type: 'set-reference',
            id: nextId(),
            features: decoded.features,
            squares: decoded.squares,
            smoothingRadius: decoded.smoothingRadius,
          },
          { signal },
        ),
      ),
    ]);

    let kept = reusable.alignment;
    if (kept) {
      await placeKept(alignment, kept.placements, working);
    } else {
      const placements = await alignBurst(alignment, {
        target: working,
        referenceSharpness: decoded.sharpness,
        ...(options.learned && { learnedAssetBase: options.learned.assetBase }),
      });
      kept = { files, reference, sizing, frames: [...frames], placements };
      input.onKeep?.({ alignment: kept });
    }
    const { placements } = kept;

    const alignedCount = countAligned(frames);
    if (alignedCount < 2) throw new PipelineError(nothingToStack(alignment));

    const trail =
      options.movers &&
      (await findBurstMovers(
        {
          workers,
          stack,
          signal,
          nextId,
          emit,
          files,
          reference,
          budgetBytes,
          kept: reusable.movers,
          onKeep: input.onKeep,
        },
        { options: options.movers, working, alignment: kept },
      ));

    const { rect, unseen } = await stackBurst(
      { alignment, terminateAligners, emit },
      { placements, working, stripRows: decoded.stripRows },
    );
    // After the last strip, when the plain mean is stacked: the render draws the trails over it.
    if (trail)
      await request(
        stack,
        { type: 'set-trail', id: nextId(), ...trail },
        { transfer: transferablesOf(trail), signal },
      );
    const fill =
      options.learnedFill && unseen > 0
        ? await fillLearned(
            { workers, stack, signal, nextId, emit },
            options.learnedFill.assetBase,
          )
        : SURROUND_FILL;
    emit('compositing', 0, 1);
    const defaults = defaultCompositeParams({
      frameCount: alignedCount,
      longEdge: Math.max(rect.width, rect.height),
    });
    const openingParams = openingCompositeParams(defaults, {
      removed: options.movers !== undefined,
      trailed: trail !== undefined,
    });
    // The slowest render of all: the first also smooths a noisy stack and fills the movers' holes.
    const opening = await request<Rendered>(
      stack,
      { type: 'render', id: nextId(), params: openingParams },
      { signal },
    );

    return {
      width: rect.width,
      height: rect.height,
      frames,
      alignedCount,
      totalCount: total,
      trailedMovers: trail !== undefined,
      unseenShare: unseen / (rect.width * rect.height),
      fill,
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
