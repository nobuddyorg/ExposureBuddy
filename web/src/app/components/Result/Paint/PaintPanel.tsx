'use client';

import { useId } from 'react';

import { useI18n } from '../../../i18n/useI18n';
import type { MaskPreset } from '../../../vision/stack/ghostMask';
import { buttonClasses } from '../../ui/buttonClasses';
import { cardClasses } from '../../ui/cardClasses';
import { labelClasses } from '../../ui/fieldClasses';
import { BrushControls } from './BrushControls';
import type { PaintController } from './usePaint';

export interface PaintPanelProps {
  paint: PaintController;
  /** While comparing with one photo there is nothing to paint on. */
  disabled: boolean;
}

/** The paint mode's card: the switch onto the picture, the brush, Undo, and the presets that do the same from a keyboard. */
export function PaintPanel({ paint, disabled }: PaintPanelProps) {
  const { t } = useI18n();
  const id = useId();
  // Spelled out per option: the i18n parity test only credits literal t('…') keys.
  const presets: Record<MaskPreset, string> = {
    everywhere: t('result.preset_everywhere'),
    nowhere: t('result.preset_nowhere'),
    top: t('result.preset_top'),
    bottom: t('result.preset_bottom'),
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className={cardClasses('space-y-3 p-4 sm:p-5')}
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className={labelClasses()}>
          {t('result.paint_title')}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t('result.paint_help')}
        </p>
      </div>
      <BrushControls
        paint={paint}
        disabled={disabled}
        labels={{
          keep: t('result.brush_keep'),
          empty: t('result.brush_empty'),
        }}
      />
      <fieldset disabled={disabled} className="space-y-1">
        <legend className={labelClasses('pb-1')}>{t('result.presets')}</legend>
        <div className="grid gap-2">
          {(['everywhere', 'nowhere', 'top', 'bottom'] as const).map(
            (preset) => (
              <button
                key={preset}
                type="button"
                data-testid={`preset-${preset}`}
                onClick={() => paint.applyPreset(preset)}
                className={buttonClasses({
                  variant: 'ghost',
                  className:
                    'justify-start text-left ring-1 ring-inset ring-border',
                })}
              >
                {presets[preset]}
              </button>
            ),
          )}
        </div>
      </fieldset>
    </section>
  );
}
