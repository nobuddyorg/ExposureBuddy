import { stripRanges } from '../vision/pipeline/budget';
import type {
  StackProgress,
  StackWorkerResponse,
} from '../vision/pipeline/protocol';
import { transferablesOf } from '../vision/pipeline/protocol';
import type { Rect, RowRange, Size } from '../vision/types';
import { onPool, warpAgain, type AlignmentRun } from './burstAlignment';
import type { Placement } from './keptWork';
import { request } from './workerPort';

type Cropped = Extract<StackWorkerResponse, { type: 'cropped' }>;
type Stacked = Extract<StackWorkerResponse, { type: 'stacked' }>;

/** What stacking needs from the run it is part of. */
export interface StackingStep {
  /** The run's align workers and stack worker: the align workers warp every strip after the first again. */
  readonly alignment: AlignmentRun;
  /** Stops the align workers, once the last strip's rows are all in the stack worker. */
  readonly terminateAligners: () => void;
  readonly emit: (stage: 'stacking', done: number, total: number) => void;
}

/** The aligned burst at the working size, and the rows of a strip the plan fits in memory at once. */
export interface StackedBurst {
  readonly placements: ReadonlyMap<number, Placement>;
  readonly working: Size;
  readonly stripRows: number;
}

/** What the stack worker made of the burst: the crop every frame covers, and how many of its pixels every frame's mask hides. */
export interface StackOutcome {
  readonly rect: Rect;
  readonly unseen: number;
}

// A strip after the first: every stacked frame is decoded and warped again, only those rows, and handed to the stack worker.
function warpStrip(
  run: AlignmentRun,
  strip: {
    readonly placements: ReadonlyMap<number, Placement>;
    readonly target: Size;
    readonly rows: RowRange;
    readonly onWarped: () => void;
  },
): Promise<void> {
  const { placements, target, rows } = strip;
  return onPool(
    run.aligners,
    [...placements],
    async (port, [index, placement]) => {
      const frame = await warpAgain(run, port, {
        index,
        placement,
        target,
        rows,
      });
      await request(
        run.stack,
        { type: 'add-rows', id: run.nextId(), index, frame, rows },
        { transfer: transferablesOf(frame), signal: run.signal },
      );
      strip.onWarped();
    },
  );
}

/** Crops the burst to what every frame covers and stacks it strip by strip, warping the frames' rows again for every strip after the first. */
export async function stackBurst(
  step: StackingStep,
  burst: StackedBurst,
): Promise<StackOutcome> {
  const { alignment, terminateAligners } = step;
  const { stack, signal, nextId } = alignment;
  const { placements, working } = burst;
  const summary = await request<Cropped>(
    stack,
    { type: 'crop', id: nextId() },
    { signal },
  );
  const strips = stripRanges(summary.rect, burst.stripRows);
  // Progress in units: stacking each strip is one, and so is warping one frame again for each strip after the first.
  const units = strips.length * (1 + placements.size) - placements.size;
  let unitsDone = 0;
  let unseen = 0;
  const emitStacking = (fraction = 0) =>
    step.emit(
      'stacking',
      Math.round(((unitsDone + fraction) / units) * 100),
      100,
    );
  emitStacking();
  for (const [position, rows] of strips.entries()) {
    if (position > 0)
      await warpStrip(alignment, {
        placements,
        target: working,
        rows,
        onWarped: () => {
          unitsDone += 1;
          emitStacking();
        },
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
  return { rect: summary.rect, unseen };
}
