'use client';

import { useI18n } from '../../i18n/useI18n';
import { buttonClasses } from '../ui/buttonClasses';

export interface ActionRowProps {
  shareSupported: boolean;
  /** The canvas shows the single photo while comparing; exporting it as the result would mislead. */
  comparing: boolean;
  onDownload: () => void;
  onShare: () => void;
  /** Back to the picker with the same photos and settings. */
  onChangeSettings: () => void;
  /** Back to an empty picker. */
  onNewPhotos: () => void;
}

/** Save and, where the browser can, share, with two quiet ways back to the picker: to change a setting, or to start with other photos. */
export function ActionRow({
  shareSupported,
  comparing,
  onDownload,
  onShare,
  onChangeSettings,
  onNewPhotos,
}: ActionRowProps) {
  const { t } = useI18n();

  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        data-testid="download"
        onClick={onDownload}
        disabled={comparing}
        className={buttonClasses({ className: 'grow basis-40' })}
      >
        {t('result.download')}
      </button>
      {shareSupported && (
        <button
          type="button"
          data-testid="share"
          onClick={onShare}
          disabled={comparing}
          className={buttonClasses({
            variant: 'secondary',
            className: 'grow basis-32',
          })}
        >
          {t('result.share')}
        </button>
      )}
      <div className="flex basis-full flex-wrap gap-2">
        <button
          type="button"
          data-testid="change-settings"
          onClick={onChangeSettings}
          className={buttonClasses({ variant: 'ghost', className: 'shrink-0' })}
        >
          {t('result.change_settings')}
        </button>
        <button
          type="button"
          data-testid="new-photos"
          onClick={onNewPhotos}
          className={buttonClasses({ variant: 'ghost', className: 'shrink-0' })}
        >
          {t('result.new_photos')}
        </button>
      </div>
    </div>
  );
}
