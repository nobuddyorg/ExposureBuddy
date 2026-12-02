'use client';

import { useId } from 'react';

import { useI18n } from '../../../i18n/useI18n';
import type { MaskPreset } from '../../../vision/stack/ghostMask';
import { buttonClasses } from '../../ui/buttonClasses';
import { cardClasses } from '../../ui/cardClasses';
import { fieldClasses, labelClasses } from '../../ui/fieldClasses';
import { BRUSH_SIZES, type Brush, type BrushSize } from './brushModel';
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
  const brushes: Record<Brush, string> = {
    keep: t('result.brush_keep'),
    empty: t('result.brush_empty'),
  };
  const sizes: Record<BrushSize, string> = {
    small: t('result.brush_small'),
    medium: t('result.brush_medium'),
    large: t('result.brush_large'),
  };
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
      <button
        type="button"
        data-testid="paint-toggle"
        aria-pressed={paint.active}
        disabled={disabled}
        onClick={paint.toggle}
        className={buttonClasses({
          variant: paint.active ? 'primary' : 'secondary',
          className: 'w-full',
        })}
      >
        {t('result.paint_toggle')}
      </button>
      {paint.active && (
        <div className="space-y-3">
          <fieldset disabled={disabled} className="space-y-1">
            <legend className={labelClasses('pb-1')}>
              {t('result.brush')}
            </legend>
            <div className="flex flex-wrap gap-x-5">
              {(['empty', 'keep'] as const).map((brush) => (
                <label
                  key={brush}
                  className="flex min-h-11 items-center gap-2 text-sm text-foreground"
                >
                  <input
                    type="radio"
                    name={`${id}-brush`}
                    value={brush}
                    checked={paint.brush === brush}
                    data-testid={`brush-${brush}`}
                    onChange={() => paint.setBrush(brush)}
                    className="h-5 w-5 accent-accent"
                  />
                  {brushes[brush]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-1">
            <label htmlFor={`${id}-size`} className={labelClasses()}>
              {t('result.brush_size')}
            </label>
            <select
              id={`${id}-size`}
              value={paint.brushSize}
              disabled={disabled}
              data-testid="brush-size"
              onChange={(event) =>
                paint.setBrushSize(event.target.value as BrushSize)
              }
              className={fieldClasses()}
            >
              {BRUSH_SIZES.map((size) => (
                <option key={size} value={size}>
                  {sizes[size]}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('result.paint_hint')}
          </p>
        </div>
      )}
      <button
        type="button"
        data-testid="paint-undo"
        disabled={disabled || !paint.canUndo}
        onClick={paint.undo}
        className={buttonClasses({ variant: 'secondary', className: 'w-full' })}
      >
        {t('result.paint_undo')}
      </button>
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
