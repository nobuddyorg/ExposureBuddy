import type {
  PipelineProgress,
  PipelineStage,
} from '../../exposure/runPipeline';
import type { ReusedStep } from '../../exposure/keptWork';
import type { useI18n } from '../../i18n/useI18n';
import type { AlignmentStatus, FrameReport } from '../../vision/types';

type Translate = ReturnType<typeof useI18n>['t'];

/** The stage as a sentence; one literal per case, so the i18n parity test sees every key. */
export function stageLabel(t: Translate, stage: PipelineStage): string {
  switch (stage) {
    case 'reference':
      return t('progress.reference');
    case 'aligning':
      return t('progress.aligning');
    case 'placing':
      return t('progress.placing');
    case 'movers':
      return t('progress.movers');
    case 'trails':
      return t('progress.trails');
    case 'stacking':
      return t('progress.stacking');
    case 'fill-model':
      return t('progress.fill_model');
    case 'filling':
      return t('progress.filling');
    case 'compositing':
      return t('progress.compositing');
  }
}

/** What one frame's status is called. */
export function frameLabel(t: Translate, status: AlignmentStatus): string {
  switch (status) {
    case 'pending':
      return t('progress.frame_pending');
    case 'reference':
      return t('progress.frame_reference');
    case 'aligned':
      return t('progress.frame_aligned');
    case 'blurred':
      return t('progress.frame_blurred');
    case 'skipped':
      return t('progress.frame_skipped');
    case 'unreadable':
      return t('progress.frame_unreadable');
  }
}

/** The inlier count for a frame that was matched, aligned or skipped; empty for the rest. */
export function frameDetail(t: Translate, frame: FrameReport): string {
  if (frame.status !== 'aligned' && frame.status !== 'skipped') return '';
  return t('progress.frame_detail', {
    inliers: frame.inliers,
    matches: frame.matches,
  });
}

/** The bar's fill as a percentage, 0–100; a zero total is an empty bar. */
export function percentDone(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

const MEBIBYTE = 1024 * 1024;

/** The step's count in the user's terms: photos, a percentage while stacking, megabytes or sections for the learned fill; empty for a step of one item. */
export function progressCount(
  t: Translate,
  { stage, done, total }: PipelineProgress,
): string {
  switch (stage) {
    case 'aligning':
    case 'placing':
    case 'movers':
    case 'trails':
      return t('progress.count_photos', { done, total });
    case 'stacking':
      return t('progress.count_percent', { percent: percentDone(done, total) });
    case 'fill-model':
      // A server that does not say how large the model is gives no total to count against.
      return total > 0
        ? t('progress.model_count', {
            done: Math.round(done / MEBIBYTE),
            total: Math.round(total / MEBIBYTE),
          })
        : '';
    case 'filling':
      return t('progress.count_sections', { done, total });
    case 'reference':
    case 'compositing':
      return '';
  }
}

/** What a step an earlier run already took is called. */
export function reusedLabel(t: Translate, step: ReusedStep): string {
  switch (step) {
    case 'aligning':
      return t('progress.reused_aligning');
    case 'movers':
      return t('progress.reused_movers');
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Seconds are rounded up to this step, so the estimate does not flicker with every report. */
const SECONDS_STEP = 5;

/** `About 40 s left for this step`, in steps of five seconds up to a minute, then in whole minutes. */
export function timeLeftLabel(t: Translate, milliseconds: number): string {
  const seconds =
    Math.max(1, Math.ceil(milliseconds / (SECONDS_STEP * SECOND))) *
    SECONDS_STEP;
  if (seconds < MINUTE / SECOND)
    return t('progress.time_left_seconds', { seconds });
  return t('progress.time_left_minutes', {
    minutes: Math.round(milliseconds / MINUTE),
  });
}
