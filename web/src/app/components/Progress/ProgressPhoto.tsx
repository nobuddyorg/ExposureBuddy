'use client';

import { useI18n } from '../../i18n/useI18n';
import { useObjectUrl } from '../ui/useObjectUrl';

/** The photo being worked on, dimmed above the progress, so the wait has something to look at. */
export function ProgressPhoto({ file }: { file: File }) {
  const { t } = useI18n();
  const url = useObjectUrl(file);
  if (url === '') return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element -- a blob: URL of a local file; next/image has nothing to optimise
    <img
      data-testid="progress-photo"
      src={url}
      alt={t('progress.photo_alt')}
      decoding="async"
      className="max-h-56 w-full rounded-lg object-cover opacity-60"
    />
  );
}
