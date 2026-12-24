import type { DetectionDetail } from '../vision/effects/detectionDetail';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  MoversSearch,
  MoversTrail,
  SingleWorkerResponse,
} from '../vision/pipeline/singleProtocol';
import type { TrailSettings } from '../vision/pipeline/trail';
import { maskUnion } from '../vision/effects/maskUnion';
import type { GrayImage, Homography, Size } from '../vision/types';
import {
  fitsKept,
  moversBytes,
  type FoundMovers,
  type KeptAlignment,
  type KeptMovers,
  type KeptWork,
} from './keptWork';
import { request, type WorkerFactory, type WorkerPort } from './workerPort';

/** How the movers of a burst are looked for and drawn. */
export interface MoversOptions {
  /** Absolute URL of the folder the model and the Wasm runtime are served from. */
  readonly assetBase: string;
  readonly detail: DetectionDetail;
  /** How many workers search the photos at once, each with a model of its own (`moverFinders`). */
  readonly finders: number;
  /**
   * With Blur, a few frames get their movers smeared along the way they went, and the long exposure shows those trails instead
   * of ghost copies. Without, the movers are removed: their shadows are left out of the background with them.
   */
  readonly trail?: TrailSettings;
}

/** What the movers step needs from the run it is part of. */
interface MoversStep {
  readonly workers: WorkerFactory;
  readonly stack: WorkerPort;
  readonly signal?: AbortSignal;
  readonly nextId: () => number;
  readonly emit: (
    stage: 'movers' | 'trails',
    done: number,
    total: number,
  ) => void;
}

/** One photo that goes into the stack, with the transform that puts it onto the reference (the identity for the reference itself). */
interface StackedPhoto {
  readonly key: number | 'reference';
  readonly file: Blob;
  readonly homography: Homography;
}

interface MoversOutcome {
  /** One mask of each kind per photo, in the order of the photos. */
  readonly found: FoundMovers;
  readonly trail?: MoversTrail;
}

type MoversSearched = Extract<
  SingleWorkerResponse,
  { type: 'movers-searched' }
>;
type MoversMasked = Extract<SingleWorkerResponse, { type: 'movers-masked' }>;
type MoversTrailed = Extract<SingleWorkerResponse, { type: 'movers-trailed' }>;
type MoversProgress = Extract<
  SingleWorkerResponse,
  { type: 'movers-progress' }
>;

/** `items` in `parts` runs of neighbours, as even as they can be. */
function shares<Item>(items: readonly Item[], parts: number): Item[][] {
  const edge = (part: number) => Math.round((part * items.length) / parts);
  return Array.from({ length: parts }, (_, part) =>
    items.slice(edge(part), edge(part + 1)),
  );
}

/** Every photo searched for movers, a share of them on each finder at the same time: `finder` and as many more as the options ask for. */
async function searchAll(
  step: MoversStep,
  run: {
    readonly photos: readonly StackedPhoto[];
    readonly working: Size;
    readonly options: MoversOptions;
  },
  finder: WorkerPort,
): Promise<MoversSearch> {
  const { workers, signal, nextId, emit } = step;
  const { photos, working, options } = run;
  const helpers = Array.from({ length: options.finders - 1 }, () =>
    workers.createSingleWorker(),
  );
  const finders = [finder, ...helpers];
  const done = finders.map(() => 0);
  // The helpers go as soon as their share is searched: the masks and the trails need one model at most.
  try {
    const answers = await Promise.all(
      shares(photos, finders.length).map((share, part) =>
        request<MoversSearched>(
          finders[part],
          {
            type: 'movers-search',
            id: nextId(),
            files: share.map(({ file }) => file),
            working,
            assetBase: options.assetBase,
            detail: options.detail,
          },
          {
            signal,
            onProgress: (message) => {
              done[part] = (message as MoversProgress).done;
              emit(
                'movers',
                done.reduce((sum, count) => sum + count, 0),
                photos.length,
              );
            },
          },
        ),
      ),
    );
    return {
      images: answers.flatMap((answer) => answer.images),
      found: answers.flatMap((answer) => answer.found),
    };
  } finally {
    helpers.forEach((helper) => helper.terminate());
  }
}

/** The masks of `found` the stack leaves out of the background: the movers, and with Remove their shadows too. */
function hiddenMasks(found: FoundMovers, options: MoversOptions): GrayImage[] {
  return options.trail
    ? [...found.moving]
    : found.moving.map((moving, index) =>
        maskUnion(moving, found.shadows[index]),
      );
}

interface MoversRun {
  readonly photos: readonly StackedPhoto[];
  readonly working: Size;
  readonly options: MoversOptions;
  /** Masks found for these photos before, in their order: only the trails are drawn again, and with Remove nothing is. */
  readonly found?: FoundMovers;
}

/** Finds the movers in every photo, or takes the masks an earlier search found, draws the trails, and gives the stack worker every mask. */
async function settleMovers(
  step: MoversStep,
  run: MoversRun,
): Promise<MoversOutcome> {
  const { stack, signal, nextId } = step;
  const { photos, options, found } = run;
  let outcome: MoversOutcome;
  if (!found) outcome = await searchAndMask(step, run);
  else if (options.trail)
    outcome = await trailAgain(step, run, { found, trail: options.trail });
  else outcome = { found };
  const masks = hiddenMasks(outcome.found, options);
  for (const [position, { key }] of photos.entries()) {
    await request(
      stack,
      { type: 'add-mask', id: nextId(), index: key, mask: masks[position] },
      { signal },
    );
  }
  return outcome;
}

/** `work` with a single-photo worker started for it, stopped again however `work` ends, a cancel included. */
async function withFinder<Result>(
  step: MoversStep,
  work: (finder: WorkerPort) => Promise<Result>,
): Promise<Result> {
  const finder = step.workers.createSingleWorker();
  // An abort rejects the request in flight, so the finally block also stops the finder on a cancel.
  try {
    return await work(finder);
  } finally {
    finder.terminate();
  }
}

/** The photos as the single-photo worker takes them, and which of them is the reference. */
const itemsOf = (photos: readonly StackedPhoto[]) => ({
  items: photos.map(({ file, homography }) => ({ file, homography })),
  reference: photos.findIndex(({ key }) => key === 'reference'),
});

const trailProgress =
  (step: MoversStep) =>
  (message: unknown): void => {
    const { done, total } = message as MoversProgress;
    step.emit('trails', done, total);
  };

/** Every photo searched, the movers judged and their shadows found, and with Blur the trails drawn. */
function searchAndMask(
  step: MoversStep,
  run: MoversRun,
): Promise<MoversOutcome> {
  const { signal, nextId, emit } = step;
  const { photos, working, options } = run;
  return withFinder(step, async (finder) => {
    emit('movers', 0, photos.length);
    const searched = await searchAll(step, run, finder);
    const answer = await request<MoversMasked>(
      finder,
      {
        type: 'movers-masks',
        id: nextId(),
        ...itemsOf(photos),
        working,
        searched,
        ...(options.trail && { trail: options.trail }),
      },
      {
        signal,
        onProgress: trailProgress(step),
        transfer: transferablesOf(searched),
      },
    );
    return {
      found: {
        moving: answer.masks,
        standing: answer.standing,
        shadows: answer.shadows,
      },
      ...(answer.trail && { trail: answer.trail }),
    };
  });
}

/** The trails drawn again over masks an earlier search found, with the settings asked for now. */
function trailAgain(
  step: MoversStep,
  run: MoversRun,
  again: { readonly found: FoundMovers; readonly trail: TrailSettings },
): Promise<MoversOutcome> {
  const { signal, nextId } = step;
  const { found, trail } = again;
  return withFinder(step, async (finder) => {
    // Sent as copies: the masks stay here for the run after this one.
    const answer = await request<MoversTrailed>(
      finder,
      {
        type: 'movers-trail',
        id: nextId(),
        ...itemsOf(run.photos),
        working: run.working,
        masks: found.moving,
        standing: found.standing,
        trail,
      },
      { signal, onProgress: trailProgress(step) },
    );
    return { found, trail: answer.trail };
  });
}

/** The reference's own transform; a function so every item gets an array of its own. */
const IDENTITY = (): Homography => Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);

/** What finding a burst's movers needs from the run beyond the movers step: its photos, its budget, and what an earlier run found. */
export interface BurstMoversRun extends MoversStep {
  readonly files: readonly Blob[];
  readonly reference: number;
  readonly budgetBytes: number;
  /** The movers an earlier run found, when they still hold for this one. */
  readonly kept?: KeptMovers;
  /** Gets the movers this run found, with the alignment they belong to, while they fit. */
  readonly onKeep?: (work: KeptWork) => void;
}

/** Finds the movers in every stacked photo, or takes over those an earlier run found, and keeps what is new while it fits. */
export async function findBurstMovers(
  run: BurstMoversRun,
  burst: {
    readonly options: MoversOptions;
    readonly working: Size;
    readonly alignment: KeptAlignment;
  },
): Promise<MoversTrail | undefined> {
  const { files, reference, kept } = run;
  const { options, working, alignment } = burst;
  // In burst order, whatever order the frames finished aligning in: the trails follow a mover from one photo to the next.
  const photos = files.flatMap((file, index): StackedPhoto[] => {
    if (index === reference)
      return [{ key: 'reference', file, homography: IDENTITY() }];
    const placement = alignment.placements.get(index);
    return placement
      ? [{ key: index, file, homography: placement.homography }]
      : [];
  });
  const settled = await settleMovers(run, {
    photos,
    working,
    options,
    ...(kept && { found: kept }),
  });
  if (!kept && fitsKept(moversBytes(settled.found), run.budgetBytes))
    run.onKeep?.({
      alignment,
      movers: { ...settled.found, detail: options.detail },
    });
  return settled.trail;
}
