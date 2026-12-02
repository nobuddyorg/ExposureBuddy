import {
  DEFAULT_BUDGET_BYTES,
  qualityLongEdge,
  stripRanges,
  type OutputQuality,
} from '../vision/pipeline/budget';
import {
  defaultCompositeParams,
  openingCompositeParams,
} from '../vision/stack/compositeParams';
import type { MoversTrail } from '../vision/pipeline/singleProtocol';
import type {
  AlignWorkerResponse,
  StackProgress,
  StackWorkerResponse,
  WorkingSizing,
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
import {
  alignBurst,
  onPool,
  placeKept,
  warpAgain,
  type AlignmentRun,
} from './burstAlignment';
import {
  settleMovers,
  type MoversOptions,
  type StackedPhoto,
} from './burstMovers';
import { PipelineError, toPipelineFailure } from './failure';
import {
  fitsKept,
  moversBytes,
  reusableFor,
  reusedSteps,
  type KeptAlignment,
  type KeptWork,
  type Placement,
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
  /** The share (0–1) of the picture where every frame showed a mover, so no frame showed the scene: filled from its surroundings. */
  readonly unseenShare: number;
  /** The picture at the params the result opens with, rendered before the run resolves, so the result screen never shows an empty canvas. */
  readonly opening: {
    readonly params: CompositeParams;
    readonly image: RgbaImage;
  };
  render(params: CompositeParams): Promise<RgbaImage>;
  renderReference(): Promise<RgbaImage>;
  dispose(): void;
}

type ReferenceDecoded = Extract<
  AlignWorkerResponse,
  { type: 'reference-decoded' }
>;
type Cropped = Extract<StackWorkerResponse, { type: 'cropped' }>;
type Stacked = Extract<StackWorkerResponse, { type: 'stacked' }>;
type Rendered = Extract<StackWorkerResponse, { type: 'rendered' }>;

/** The reference's own transform; a function so every item gets an array of its own. */
const IDENTITY = (): Homography => Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);

function pendingReport(index: number): FrameReport {
  return { index, status: 'pending', matches: 0, inliers: 0 };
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

  const decodeReference = async (index: number): Promise<ReferenceDecoded> => {
    const response = await request<AlignWorkerResponse>(
      aligners[0],
      {
        type: 'decode-reference',
        id: nextId(),
        file: files[index],
        sizing,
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

  // A strip after the first: every stacked frame is decoded and warped again, only those rows, and handed to the stack worker.
  const warpStrip = (
    placements: ReadonlyMap<number, Placement>,
    target: Size,
    rows: RowRange,
    onDone: () => void,
  ) =>
    onPool(aligners, [...placements], async (port, [index, placement]) => {
      const frame = await warpAgain(alignment, port, {
        index,
        placement,
        target,
        rows,
      });
      await request(
        stack,
        { type: 'add-rows', id: nextId(), index, frame, rows },
        { transfer: transferablesOf(frame), signal },
      );
      onDone();
    });

  // Finds the movers in every stacked photo, or takes over those an earlier run found, and keeps what is new while it fits.
  const moversOf = async (
    movers: MoversOptions,
    { working, alignment }: { working: Size; alignment: KeptAlignment },
  ): Promise<MoversTrail | undefined> => {
    const photos: StackedPhoto[] = [
      { key: 'reference', file: files[reference], homography: IDENTITY() },
      ...[...alignment.placements].map(([key, { homography }]) => ({
        key,
        file: files[key],
        homography,
      })),
    ];
    const settled = await settleMovers(
      { workers, stack, signal, nextId, emit },
      {
        photos,
        working,
        options: movers,
        ...(reusable.movers && { found: reusable.movers }),
      },
    );
    if (!reusable.movers && fitsKept(moversBytes(settled.found), budgetBytes))
      input.onKeep?.({
        alignment,
        movers: { ...settled.found, detail: movers.detail },
      });
    return settled.trail;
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
    if (alignedCount < 2)
      throw new PipelineError({ kind: 'too_few_aligned', count: alignedCount });

    const trail =
      options.movers &&
      (await moversOf(options.movers, { working, alignment: kept }));

    const summary = await request<Cropped>(
      stack,
      { type: 'crop', id: nextId() },
      { signal },
    );
    const strips = stripRanges(summary.rect, decoded.stripRows);
    // Progress in units: stacking each strip is one, and so is warping one frame again for each strip after the first.
    const units = strips.length * (1 + placements.size) - placements.size;
    let unitsDone = 0;
    let unseen = 0;
    const emitStacking = (fraction = 0) =>
      emit('stacking', Math.round(((unitsDone + fraction) / units) * 100), 100);
    emitStacking();
    for (const [position, rows] of strips.entries()) {
      if (position > 0)
        await warpStrip(placements, working, rows, () => {
          unitsDone += 1;
          emitStacking();
        });
      // Every row the last strip needs is in the stack worker now; freeing the pool before stacking lowers the peak.
      if (position === strips.length - 1) terminateAligners();
      const stacked = await request<Stacked>(
        stack,
        { type: 'stack-rows', id: nextId(), rows },
        {
          signal,
          onProgress: (message) =>
            emitStacking((message as StackProgress).fraction),
        },
      );
      unitsDone += 1;
      unseen = stacked.unseen;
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
      width: summary.rect.width,
      height: summary.rect.height,
      frames,
      alignedCount,
      totalCount: total,
      trailedMovers: trail !== undefined,
      unseenShare: unseen / (summary.rect.width * summary.rect.height),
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
