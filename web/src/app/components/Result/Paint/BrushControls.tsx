'use client';

import { useId } from 'react';

import { useI18n } from '../../../i18n/useI18n';
import { buttonClasses } from '../../ui/buttonClasses';
import { fieldClasses, labelClasses } from '../../ui/fieldClasses';
import { BRUSH_SIZES, type Brush, type BrushSize } from './brushModel';
import type { PaintController } from './usePaint';

export interface BrushControlsProps {
  paint: PaintController;
  disabled: boolean;
  /** What each brush is called where it is used: the ghost brush keeps ghosts, the single photo's adds people. */
  labels: Record<Brush, string>;
}

/** The switch onto the picture, the brush and its size while it is on, and Undo: shared by the burst's and the single photo's result. */
export function BrushControls({ paint, disabled, labels }: BrushControlsProps) {
  const { t } = useI18n();
  const id = useId();
  // Spelled out per option: the i18n parity test only credits literal t('…') keys.
  const sizes: Record<BrushSize, string> = {
    small: t('result.brush_small'),
    medium: t('result.brush_medium'),
    large: t('result.brush_large'),
  };

  return (
    <>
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
                  {labels[brush]}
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
    </>
  );
}
