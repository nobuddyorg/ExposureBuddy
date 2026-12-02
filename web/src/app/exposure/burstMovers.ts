import type { DetectionDetail } from '../vision/effects/tiles';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  MoversSearch,
  MoversTrail,
  SingleWorkerResponse,
} from '../vision/pipeline/singleProtocol';
import type { TrailSettings } from '../vision/pipeline/trail';
import type { Homography, Size } from '../vision/types';
import type { FoundMovers } from './keptWork';
import { request, type WorkerFactory, type WorkerPort } from './workerPort';

/** How the movers of a burst are looked for and drawn. */
export interface MoversOptions {
  /** Absolute URL of the folder the model and the Wasm runtime are served from. */
  readonly assetBase: string;
  readonly detail: DetectionDetail;
  /** How many workers search the photos at once, each with a model of its own (`moverFinders`). */
  readonly finders: number;
  /** A few frames get their movers smeared along the way they went, and the long exposure shows those trails instead of ghost copies. */
  readonly trail: TrailSettings;
}

/** What the movers step needs from the run it is part of. */
export interface MoversStep {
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
export interface StackedPhoto {
  readonly key: number | 'reference';
  readonly file: Blob;
  readonly homography: Homography;
}

export interface MoversOutcome {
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

/** Finds the movers in every photo, or takes the masks an earlier search found, draws the trails, and gives the stack worker every mask. */
export async function settleMovers(
  step: MoversStep,
  run: {
    readonly photos: readonly StackedPhoto[];
    readonly working: Size;
    readonly options: MoversOptions;
    /** Masks found for these photos before, in their order: only the trails are drawn again. */
    readonly found?: FoundMovers;
  },
): Promise<MoversOutcome> {
  const { workers, stack, signal, nextId, emit } = step;
  const { photos, working, options, found } = run;
  const items = photos.map(({ file, homography }) => ({ file, homography }));
  const onProgress = (message: unknown) => {
    const { done, total } = message as MoversProgress;
    emit('trails', done, total);
  };
  const finder = workers.createSingleWorker();
  // An abort rejects the request in flight, so the finally block also stops the finder on a cancel.
  try {
    let outcome: MoversOutcome;
    if (found) {
      // Sent as copies: the masks stay here for the run after this one.
      const answer = await request<MoversTrailed>(
        finder,
        {
          type: 'movers-trail',
          id: nextId(),
          items,
          working,
          masks: found.moving,
          standing: found.standing,
          trail: options.trail,
        },
        { signal, onProgress },
      );
      outcome = { found, trail: answer.trail };
    } else {
      emit('movers', 0, photos.length);
      const searched = await searchAll(step, run, finder);
      const answer = await request<MoversMasked>(
        finder,
        {
          type: 'movers-masks',
          id: nextId(),
          items,
          working,
          searched,
          trail: options.trail,
        },
        { signal, onProgress, transfer: transferablesOf(searched) },
      );
      outcome = {
        found: { moving: answer.masks, standing: answer.standing },
        ...(answer.trail && { trail: answer.trail }),
      };
    }
    for (const [position, { key }] of photos.entries()) {
      await request(
        stack,
        {
          type: 'add-mask',
          id: nextId(),
          index: key,
          mask: outcome.found.moving[position],
        },
        { signal },
      );
    }
    return outcome;
  } finally {
    finder.terminate();
  }
}
