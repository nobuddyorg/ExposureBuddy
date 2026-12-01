'use client';

import { useId } from 'react';

import type { SingleProgress as Progress } from '../../exposure/runSingle';
import { useI18n } from '../../i18n/useI18n';
import { ProgressPhoto } from '../Progress/ProgressPhoto';
import { StepStatus } from '../Progress/StepStatus';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { singleCount, singlePercent, singleStageLabel } from './labels';

export interface SingleProgressProps {
  progress: Progress;
  /** The photo, shown dimmed while its people are found; none before one is picked. */
  photo?: File;
  /** What the current step still needs at its pace so far; absent until a few of its items are done. */
  millisecondsLeft?: number;
  onCancel: () => void;
}

/** The screen shown while one photo is read and its people found: the photo, the step, one bar, and the way out. */
export default function SingleProgress({
  progress,
  photo,
  millisecondsLeft,
  onCancel,
}: SingleProgressProps) {
  const { t } = useI18n();
  const titleId = useId();
  const percent = singlePercent(progress);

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
          {t('progress.single_title')}
        </h1>
        <span
          aria-hidden="true"
          className="mt-1 h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-control-border border-t-accent"
        />
      </div>

      {photo && <ProgressPhoto file={photo} />}

      <StepStatus
        stage={singleStageLabel(t, progress.stage)}
        count={singleCount(t, progress)}
        bar={{ now: percent, max: 100, percent }}
        millisecondsLeft={millisecondsLeft}
      />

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
