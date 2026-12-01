'use client';

import { useId } from 'react';

import { useI18n } from '../../i18n/useI18n';
import type { OutputQuality } from '../../vision/pipeline/budget';
import { fieldClasses, labelClasses } from '../ui/fieldClasses';

export interface OutputSizeFieldProps {
  value: OutputQuality;
  /** What the photos come out at with this size, read out with the select. */
  line: string;
  onChange: (quality: OutputQuality) => void;
}

/** The output size, offered for a burst and for one photo alike, with the line that says what comes out. */
export function OutputSizeField({
  value,
  line,
  onChange,
}: OutputSizeFieldProps) {
  const { t } = useI18n();
  const selectId = useId();
  const lineId = useId();
  // Spelled out per option: the i18n parity test only sees literal t('…') keys.
  const options: readonly { value: OutputQuality; label: string }[] = [
    { value: 'low', label: t('picker.quality_low') },
    { value: 'standard', label: t('picker.quality_standard') },
    { value: 'high', label: t('picker.quality_high') },
    { value: 'original', label: t('picker.quality_original') },
  ];

  return (
    <div>
      <label htmlFor={selectId} className={labelClasses('mb-1.5')}>
        {t('picker.quality')}
      </label>
      <select
        id={selectId}
        data-testid="quality-select"
        value={value}
        aria-describedby={lineId}
        onChange={(event) => onChange(event.target.value as OutputQuality)}
        className={fieldClasses()}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <p
        id={lineId}
        data-testid="result-size"
        aria-live="polite"
        className="mt-1.5 min-h-4 text-xs text-muted-foreground"
      >
        {line}
      </p>
    </div>
  );
}
