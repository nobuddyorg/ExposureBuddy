import type { DetectionDetail } from '../vision/effects/tiles';
import type {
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

type MoversMasked = Extract<SingleWorkerResponse, { type: 'movers-masked' }>;
type MoversTrailed = Extract<SingleWorkerResponse, { type: 'movers-trailed' }>;
type MoversProgress = Extract<
  SingleWorkerResponse,
  { type: 'movers-progress' }
>;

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
    const { phase, done, total } = message as MoversProgress;
    emit(phase === 'search' ? 'movers' : 'trails', done, total);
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
      const answer = await request<MoversMasked>(
        finder,
        {
          type: 'movers-masks',
          id: nextId(),
          items,
          working,
          assetBase: options.assetBase,
          detail: options.detail,
          trail: options.trail,
        },
        { signal, onProgress },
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
