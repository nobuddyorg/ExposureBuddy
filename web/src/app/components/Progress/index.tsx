'use client';

import { useId } from 'react';

import type { PipelineProgress } from '../../exposure/runPipeline';
import { useI18n } from '../../i18n/useI18n';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { Icon } from '../ui/Icon';
import { FrameChip } from './FrameChip';
import { percentDone, progressCount, reusedLabel, stageLabel } from './labels';
import { ProgressPhoto } from './ProgressPhoto';
import { StepStatus } from './StepStatus';

export interface ProgressProps {
  progress: PipelineProgress;
  /** The reference photo, shown dimmed while the burst is combined; none before one is picked. */
  photo?: File;
  /** What the current step still needs at its pace so far; absent until a few of its items are done. */
  millisecondsLeft?: number;
  onCancel: () => void;
}

/** The screen shown while the pipeline runs: the reference photo, the step, a bar, one chip per photo, and the way out. */
export default function Progress({
  progress,
  photo,
  millisecondsLeft,
  onCancel,
}: ProgressProps) {
  const { t } = useI18n();
  const titleId = useId();

  return (
    <section
      data-testid="progress"
      aria-labelledby={titleId}
      className={cardClasses(
        'fade-up mx-auto flex max-w-3xl flex-col gap-6 p-5 sm:p-8',
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <h1 id={titleId} className="font-display text-2xl font-semibold">
          {t('progress.title')}
        </h1>
        <span
          aria-hidden="true"
          className="mt-1 h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-control-border border-t-accent"
        />
      </div>

      {photo && <ProgressPhoto file={photo} />}

      <StepStatus
        stage={stageLabel(t, progress.stage)}
        count={progressCount(t, progress)}
        bar={{
          now: progress.done,
          max: progress.total,
          percent: percentDone(progress.done, progress.total),
        }}
        millisecondsLeft={millisecondsLeft}
      />

      {progress.reused.length > 0 && (
        <div data-testid="progress-reused" className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{t('progress.reused_title')}</p>
          <ul className="flex flex-col gap-1">
            {progress.reused.map((step) => (
              <li
                key={step}
                data-testid="progress-reused-step"
                data-step={step}
                className="flex items-center gap-1.5 text-sm text-muted-foreground"
              >
                <Icon name="check" className="h-4 w-4 shrink-0 text-accent" />
                {reusedLabel(t, step)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {progress.frames.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {progress.frames.map((frame) => (
            <FrameChip key={frame.index} frame={frame} />
          ))}
        </ul>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          data-testid="cancel"
          onClick={onCancel}
          className={buttonClasses({
            variant: 'secondary',
            className: 'w-full sm:w-auto',
          })}
        >
          {t('progress.cancel')}
        </button>
      </div>
    </section>
  );
}
