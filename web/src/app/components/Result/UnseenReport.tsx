'use client';

import type { UnseenFill } from '../../exposure/burstFill';
import { useI18n } from '../../i18n/useI18n';
import { Switch } from '../ui/Switch';

export interface UnseenReportProps {
  /** The share (0–1) of the picture no photo showed; nothing is said when it is 0. */
  share: number;
  fill: UnseenFill;
  /** Whether the invented area is outlined over the picture. */
  showInvented: boolean;
  onShowInvented: (show: boolean) => void;
}

/** What share of the picture no photo showed and how it was filled; with the learned model, a switch that outlines what it invented. */
export function UnseenReport({
  share,
  fill,
  showInvented,
  onShowInvented,
}: UnseenReportProps) {
  const { t } = useI18n();
  if (share <= 0) return null;
  // A tenth of a percent at least: a share this line names is never shown as 0.
  const percent = Math.max(0.1, Math.round(share * 1000) / 10);

  return (
    <>
      <p data-testid="result-unseen" className="pt-1 text-sm text-foreground">
        {fill.kind === 'learned'
          ? t('result.unseen_learned', { percent })
          : t('result.unseen', { percent })}
      </p>
      {fill.kind === 'failed' && (
        <p
          role="alert"
          data-testid="result-fill-error"
          className="pt-1 text-sm text-foreground"
        >
          {t('result.fill_failed', { message: fill.message })}
        </p>
      )}
      {fill.kind === 'learned' && (
        <Switch
          checked={showInvented}
          label={t('result.show_invented')}
          help={t('result.show_invented_help')}
          testId="invented-toggle"
          onChange={onShowInvented}
        />
      )}
    </>
  );
}
