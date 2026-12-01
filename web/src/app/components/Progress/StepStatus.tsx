'use client';

import { useI18n } from '../../i18n/useI18n';
import { timeLeftLabel } from './labels';

export interface StepStatusProps {
  /** The step as a sentence; it also names the bar. */
  stage: string;
  /** The step's count in the user's terms; empty for a step of one item. */
  count: string;
  bar: {
    readonly now: number;
    readonly max: number;
    /** The fill, 0–100. */
    readonly percent: number;
  };
  /** What the step still needs at its pace so far; absent until a few of its items are done. */
  millisecondsLeft?: number;
}

/** The step being worked on: its name, its count, the bar and, once known, the time it still needs. */
export function StepStatus({
  stage,
  count,
  bar,
  millisecondsLeft,
}: StepStatusProps) {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-2">
      {/* Polite, on the step only: each frame's chip, or the estimate, changing would otherwise be read out too. */}
      <div aria-live="polite" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p data-testid="progress-stage" className="font-medium">
            {stage}
          </p>
          {count !== '' && (
            <p
              data-testid="progress-count"
              className="text-sm text-muted-foreground tabular-nums"
            >
              {count}
            </p>
          )}
        </div>
        <div
          role="progressbar"
          data-testid="progress-bar"
          aria-label={stage}
          aria-valuemin={0}
          aria-valuenow={bar.now}
          aria-valuemax={bar.max}
          aria-valuetext={count === '' ? stage : `${stage}: ${count}`}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
            style={{ width: `${bar.percent}%` }}
          />
        </div>
      </div>
      {millisecondsLeft !== undefined && (
        <p
          data-testid="progress-time-left"
          className="text-sm text-muted-foreground tabular-nums"
        >
          {timeLeftLabel(t, millisecondsLeft)}
        </p>
      )}
    </div>
  );
}
