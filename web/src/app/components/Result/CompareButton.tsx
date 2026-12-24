'use client';

import { useI18n } from '../../i18n/useI18n';
import { Icon } from '../ui/Icon';
import { iconButtonClasses } from '../ui/buttonClasses';

/** The toggle that swaps the result for one original photo; the word shows beside the icon from a 384 px wide screen up. */
export function CompareButton({
  pressed,
  onToggle,
  testId,
  className,
}: {
  pressed: boolean;
  onToggle: () => void;
  testId: string;
  /** Where it sits: on the corner of the image, or in the full-screen toolbar. */
  className: string;
}) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={t('result.compare')}
      title={t('result.compare')}
      aria-pressed={pressed}
      onClick={onToggle}
      className={iconButtonClasses({
        variant: 'secondary',
        className: `gap-2 text-sm font-medium min-[24rem]:w-auto min-[24rem]:px-3 ${pressed ? 'ring-2 ring-accent!' : ''} ${className}`,
      })}
    >
      <Icon name="compare" />
      <span className="hidden min-[24rem]:inline">
        {t('result.compare_short')}
      </span>
    </button>
  );
}
