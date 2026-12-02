import type { FillWorkerResponse } from '../vision/pipeline/fillProtocol';
import {
  transferablesOf,
  type StackWorkerResponse,
} from '../vision/pipeline/protocol';
import type { GrayImage } from '../vision/types';
import {
  isAbortError,
  request,
  type WorkerFactory,
  type WorkerPort,
} from './workerPort';

/** How what no photo showed was filled: from its surroundings, by the learned model (which invented `invented`), or the model failed. */
export type UnseenFill =
  | { readonly kind: 'surround' }
  | { readonly kind: 'learned'; readonly invented: GrayImage }
  | { readonly kind: 'failed'; readonly message: string };

export const SURROUND_FILL: UnseenFill = { kind: 'surround' };

/** What the learned fill needs from the run it is part of. */
export interface FillStep {
  readonly workers: WorkerFactory;
  readonly stack: WorkerPort;
  readonly signal?: AbortSignal;
  readonly nextId: () => number;
  readonly emit: (
    stage: 'fill-model' | 'filling',
    done: number,
    total: number,
  ) => void;
}

type Unseen = Extract<StackWorkerResponse, { type: 'unseen' }>;
type Filled = Extract<FillWorkerResponse, { type: 'filled' }>;
type FillProgress = Extract<FillWorkerResponse, { type: 'fill-progress' }>;

/**
 * Has a worker of its own invent what no photo showed with the inpainting model from `assetBase`, and the stack worker take it
 * as its background. The stack worker fills the area from its surroundings first, so a model that fails leaves that fill, and the
 * failure is reported rather than thrown; only a cancel ends the run.
 */
export async function fillLearned(
  step: FillStep,
  assetBase: string,
): Promise<UnseenFill> {
  const { stack, signal, nextId, emit } = step;
  const unseen = await request<Unseen>(
    stack,
    { type: 'take-unseen', id: nextId() },
    { signal },
  );
  emit('fill-model', 0, 0);
  const filler = step.workers.createFillWorker();
  try {
    const { image, holes } = await request<Filled>(
      filler,
      {
        type: 'fill',
        id: nextId(),
        image: unseen.image,
        holes: unseen.holes,
        assetBase,
      },
      {
        transfer: transferablesOf(unseen),
        signal,
        onProgress: (message) => {
          const { phase, done, total } = message as FillProgress;
          emit(phase === 'model' ? 'fill-model' : 'filling', done, total);
        },
      },
    );
    await request(
      stack,
      { type: 'adopt-fill', id: nextId(), image },
      { transfer: transferablesOf(image), signal },
    );
    return { kind: 'learned', invented: holes };
  } catch (error) {
    if (isAbortError(error)) throw error;
    // A request rejects with an Error whatever went wrong: the worker's own message, or its failure to start.
    return { kind: 'failed', message: (error as Error).message };
  } finally {
    filler.terminate();
  }
}
