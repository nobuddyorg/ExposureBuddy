'use client';

import { useI18n } from '../../i18n/useI18n';
import { Switch } from '../ui/Switch';

export interface TrailsSwitchProps {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

/** The light-trails switch. */
export function TrailsSwitch({
  checked,
  disabled,
  onChange,
}: TrailsSwitchProps) {
  const { t } = useI18n();

  return (
    <div className="pb-2">
      <Switch
        checked={checked}
        disabled={disabled}
        label={t('result.trails')}
        help={t('result.trails_help')}
        testId="trails-toggle"
        onChange={onChange}
      />
    </div>
  );
}
