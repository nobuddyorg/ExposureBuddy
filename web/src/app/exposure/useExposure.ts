'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

import type { OutputQuality } from '../vision/pipeline/budget';
import { moverFinders } from '../vision/pipeline/moverFinders';
import type { DeviceProfile } from './deviceProfile';
import type { FailedRun } from './diagnostics';
import { toPipelineFailure } from './failure';
import type { KeptWork } from './keptWork';
import { pageAssetBase } from './ml/assetBase';
import { inferenceThreads } from './ml/runtimeSupport';
import type { BurstMovers } from './moversChoice';
import {
  runPipeline,
  type ExposureResult,
  type PipelineProgress,
} from './runPipeline';
import { followPace, millisecondsLeft, type StepPace } from './timeLeft';
import { useInferenceBackend } from './useInferenceBackend';
import type { WorkerFactory } from './workerPort';

type ExposureState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'running';
      readonly progress: PipelineProgress;
      /** What the current step still needs at its pace so far, once a few of its items are done. */
      readonly millisecondsLeft?: number;
    }
  | { readonly status: 'ready'; readonly result: ExposureResult }
  | ({ readonly status: 'failed' } & FailedRun);

/** The photos to combine and the index of the one the others align to. */
export interface Burst {
  readonly files: readonly File[];
  readonly reference: number;
  /** When set, people, vehicles and animals are searched for in every frame and removed from the background or turned into trails. */
  readonly movers?: BurstMovers;
}

export interface ExposureController {
  readonly state: ExposureState;
  start(burst: Burst, quality: OutputQuality): void;
  /** Aborts a run in flight or discards a result; either way back to idle. What the runs worked out stays for the next one. */
  reset(): void;
  /** Drops what earlier runs worked out about the photos: they are not the ones the next run gets. */
  forget(): void;
}

interface Run {
  readonly controller: AbortController;
  result: ExposureResult | null;
}

const INITIAL_PROGRESS: PipelineProgress = {
  stage: 'reference',
  done: 0,
  total: 1,
  frames: [],
  reused: [],
};

/** Aborts the run in `activeRun`, if any, and frees its result. */
function disposeRun(activeRun: RefObject<Run | null>): void {
  const run = activeRun.current;
  if (!run) return;
  activeRun.current = null;
  run.controller.abort();
  run.result?.dispose();
}

/** Drives one burst through the pipeline, with as many workers and as much memory as `device` allows. */
export function useExposure(
  workers: WorkerFactory,
  device: DeviceProfile,
): ExposureController {
  const [state, setState] = useState<ExposureState>({ status: 'idle' });
  const activeRun = useRef<Run | null>(null);
  // For the session only: alignments and masks of the photos picked now, bounded by the memory budget.
  const kept = useRef<KeptWork>({});
  const backend = useInferenceBackend();

  useEffect(() => () => disposeRun(activeRun), []);

  const start = useCallback(
    ({ files, reference, movers }: Burst, quality: OutputQuality) => {
      disposeRun(activeRun);
      const run: Run = { controller: new AbortController(), result: null };
      activeRun.current = run;
      let lastProgress = INITIAL_PROGRESS;
      let pace: StepPace | undefined;
      setState({ status: 'running', progress: INITIAL_PROGRESS });
      runPipeline({
        files,
        reference,
        names: files.map((file) => file.name),
        options: {
          quality,
          poolSize: device.poolSize,
          budgetBytes: device.budgetBytes,
          learned: { assetBase: pageAssetBase() },
          movers: movers && {
            assetBase: pageAssetBase(),
            detail: movers.detail,
            finders: moverFinders({
              backend,
              threads: inferenceThreads(backend, window),
              poolSize: device.poolSize,
              budgetBytes: device.budgetBytes,
            }),
            ...(movers.look === 'blur' && {
              trail: { standingBlur: movers.standingBlur },
            }),
          },
          ...(movers?.look === 'remove' &&
            movers.fill === 'learned' && {
              learnedFill: { assetBase: pageAssetBase() },
            }),
        },
        workers,
        signal: run.controller.signal,
        kept: kept.current,
        // An abandoned run keeps nothing: abandoning it aborts every request it could have kept the answer of.
        onKeep: (work) => {
          kept.current = work;
        },
        // Progress only reaches a live run: abandoning one terminates its workers first.
        onProgress: (progress) => {
          lastProgress = progress;
          pace = followPace(pace, {
            step: progress.stage,
            done: progress.done,
            total: progress.total,
            at: performance.now(),
          });
          setState({
            status: 'running',
            progress,
            millisecondsLeft: millisecondsLeft(pace),
          });
        },
      }).then(
        // Only an active run can resolve: abandoning one aborts it, and an aborted run rejects.
        (result) => {
          run.result = result;
          setState({ status: 'ready', result });
        },
        (error: unknown) => {
          if (activeRun.current !== run) return;
          activeRun.current = null;
          setState({
            status: 'failed',
            failure: toPipelineFailure(error),
            photoCount: files.length,
            quality,
            progress: lastProgress,
          });
        },
      );
    },
    [backend, device, workers],
  );

  const reset = () => {
    disposeRun(activeRun);
    setState({ status: 'idle' });
  };

  const forget = () => {
    kept.current = {};
  };

  return { state, start, reset, forget };
}
