/** One progress report of a run, stamped with the time it arrived (milliseconds, any monotonic clock). */
export interface PaceReport {
  /** The step the count belongs to; a new step starts a new pace. */
  readonly step: string;
  readonly done: number;
  readonly total: number;
  readonly at: number;
}

/** How fast the current step has gone so far: where it was first seen, where it is now, and how often the count moved on. */
export interface StepPace {
  readonly step: string;
  readonly total: number;
  readonly startDone: number;
  readonly startAt: number;
  readonly done: number;
  readonly at: number;
  readonly advances: number;
}

/** Reports that must have moved the count on before the pace is trusted: the first item also carries the step's start-up. */
export const MIN_ADVANCES = 3;

/** The pace after `report`; a new step, a new total or a count that went back starts the pace afresh. */
export function followPace(
  pace: StepPace | undefined,
  report: PaceReport,
): StepPace {
  const { step, done, total, at } = report;
  const sameStep =
    pace !== undefined &&
    pace.step === step &&
    pace.total === total &&
    done >= pace.done;
  if (!sameStep)
    return { step, total, startDone: done, startAt: at, done, at, advances: 0 };
  return {
    ...pace,
    done,
    at,
    advances: done > pace.done ? pace.advances + 1 : pace.advances,
  };
}

/** Milliseconds the step still needs at its pace so far; none until a few items are done, nor once all are. */
export function millisecondsLeft(pace: StepPace): number | undefined {
  if (pace.advances < MIN_ADVANCES || pace.done >= pace.total) return undefined;
  const perItem = (pace.at - pace.startAt) / (pace.done - pace.startDone);
  return (pace.total - pace.done) * perItem;
}
