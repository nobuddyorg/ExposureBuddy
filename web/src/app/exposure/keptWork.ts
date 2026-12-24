import type { DetectionDetail } from '../vision/effects/detectionDetail';
import type { WorkingSizing } from '../vision/pipeline/protocol';
import type { Placement } from '../vision/warp/warp';
import type { FrameReport, GrayImage } from '../vision/types';

/** How one aligned frame was put onto the reference, mesh included: a placement warps it again without matching it again. */
export type { Placement };

/** What aligning a burst found, valid while the photos, the reference and the working geometry stay as they were. */
export interface KeptAlignment {
  readonly files: readonly Blob[];
  readonly reference: number;
  /** What the working size was decided from: the same inputs give the same size, so the transforms still fit. */
  readonly sizing: WorkingSizing;
  /** Every photo's verdict, the blurred ones included. */
  readonly frames: readonly FrameReport[];
  /** Every frame that goes into the stack, by burst index, the reference left out. */
  readonly placements: ReadonlyMap<number, Placement>;
}

/** The movers found in the reference and every placed frame, in burst order; laid over the reference at the alignment size. */
export interface FoundMovers {
  readonly moving: readonly GrayImage[];
  /** Where people stand about, which the trails may blur. */
  readonly standing: readonly GrayImage[];
  /** The movers' shadows, which Remove leaves out with them. */
  readonly shadows: readonly GrayImage[];
}

/** The movers one search found; they belong to the alignment kept beside them. */
export interface KeptMovers extends FoundMovers {
  readonly detail: DetectionDetail;
}

/** The per-frame work earlier runs did on these photos; movers are kept only beside the alignment they were found with. */
export interface KeptWork {
  readonly alignment?: KeptAlignment;
  readonly movers?: KeptMovers;
}

/** A step a run took from an earlier one instead of doing it again. */
export type ReusedStep = 'aligning' | 'movers';

/** What a run is about to do, as far as it decides what earlier work still holds. */
export interface RunKey {
  readonly files: readonly Blob[];
  readonly reference: number;
  readonly sizing: WorkingSizing;
  /** How hard the movers are searched for; none when they are not. */
  readonly detail?: DetectionDetail;
}

/** Kept masks may take up to this share of the memory budget; beyond it they are searched for again. */
export const KEPT_MOVERS_SHARE = 0.25;

const sameFiles = (kept: readonly Blob[], run: readonly Blob[]) =>
  kept.length === run.length &&
  kept.every((file, index) => file === run[index]);

const sameSizing = (kept: WorkingSizing, run: WorkingSizing) =>
  kept.frameCount === run.frameCount &&
  kept.budgetBytes === run.budgetBytes &&
  kept.maxLongEdge === run.maxLongEdge &&
  kept.requestedWorkers === run.requestedWorkers;

/** The part of `work` that `run` can take over: other photos, another reference or another working size void all of it, another search detail the movers. */
export function reusableFor(work: KeptWork, run: RunKey): KeptWork {
  const { alignment, movers } = work;
  if (
    !alignment ||
    alignment.reference !== run.reference ||
    !sameFiles(alignment.files, run.files) ||
    !sameSizing(alignment.sizing, run.sizing)
  )
    return {};
  if (!movers || movers.detail !== run.detail) return { alignment };
  return { alignment, movers };
}

/** The steps a run with `reusable` skips, in the order the pipeline would take them. */
export function reusedSteps(reusable: KeptWork): ReusedStep[] {
  return [
    ...(reusable.alignment ? (['aligning'] as const) : []),
    ...(reusable.movers ? (['movers'] as const) : []),
  ];
}

/** Bytes the masks hold. */
export function moversBytes({
  moving,
  standing,
  shadows,
}: FoundMovers): number {
  return [...moving, ...standing, ...shadows].reduce(
    (sum, mask) => sum + mask.data.byteLength,
    0,
  );
}

/** Whether masks of `bytes` may stay in memory between runs under `budgetBytes`. */
export function fitsKept(bytes: number, budgetBytes: number): boolean {
  return bytes <= budgetBytes * KEPT_MOVERS_SHARE;
}
