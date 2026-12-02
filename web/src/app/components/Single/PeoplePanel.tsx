'use client';

import { useId } from 'react';

import { useI18n } from '../../i18n/useI18n';
import type { FoundInstances } from '../../vision/effects/instanceMask';
import { BrushControls } from '../Result/Paint/BrushControls';
import type { PaintController } from '../Result/Paint/usePaint';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { labelClasses } from '../ui/fieldClasses';

export interface PeoplePanelProps {
  found: FoundInstances;
  excluded: readonly number[];
  /** Leaves the instance at `index` out of the effect, or brings it back. */
  onToggle: (index: number) => void;
  /** Whether the detection is laid over the picture. */
  showing: boolean;
  onShowingChange: (showing: boolean) => void;
  paint: PaintController;
  /** While comparing with the photo there is nothing to correct on. */
  disabled: boolean;
}

/**
 * The card that corrects what the model found: the detection shown over the picture, every instance as a button in reading
 * order that leaves it out or brings it back (Space or Enter from a keyboard), and the brush for what it missed or took wrongly.
 */
export function PeoplePanel({
  found,
  excluded,
  onToggle,
  showing,
  onShowingChange,
  paint,
  disabled,
}: PeoplePanelProps) {
  const { t } = useI18n();
  const id = useId();

  return (
    <section
      aria-labelledby={`${id}-title`}
      className={cardClasses('space-y-3 p-4 sm:p-5')}
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className={labelClasses()}>
          {t('single.people_title')}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t('single.people_help')}
        </p>
      </div>
      <button
        type="button"
        data-testid="people-toggle"
        aria-pressed={showing}
        disabled={disabled}
        onClick={() => onShowingChange(!showing)}
        className={buttonClasses({
          variant: showing ? 'primary' : 'secondary',
          className: 'w-full',
        })}
      >
        {t('single.people_toggle')}
      </button>
      {showing && (
        <ul className="grid grid-cols-2 gap-2">
          {found.instances.map((_, index) => {
            const included = !excluded.includes(index);
            const name = { number: index + 1 };
            return (
              <li key={index}>
                <button
                  type="button"
                  data-testid="person-toggle"
                  disabled={disabled}
                  onClick={() => onToggle(index)}
                  className={buttonClasses({
                    variant: 'ghost',
                    className: `w-full justify-start text-left ring-1 ring-inset ${included ? 'ring-accent' : 'ring-border text-muted-foreground'}`,
                  })}
                >
                  {included
                    ? t('single.person_included', name)
                    : t('single.person_excluded', name)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <BrushControls
        paint={paint}
        disabled={disabled}
        labels={{
          keep: t('single.brush_in'),
          empty: t('single.brush_out'),
        }}
      />
    </section>
  );
}
