'use client';

import { useId, useState } from 'react';

import type { DeviceProfile } from '../../exposure/deviceProfile';
import {
  DETECTION_DETAILS_IN_ORDER,
  MOVERS_MODES,
  STANDING_PEOPLE_IN_ORDER,
  type BurstSettings,
  type MoversChoice,
  type MoversMode,
  type StandingPeople,
  type UnseenFillChoice,
} from '../../exposure/moversChoice';
import {
  resolveQuality,
  type SizePreference,
} from '../../exposure/sizePreference';
import {
  photoSizeOrTypical,
  type ReferenceSize,
} from '../../exposure/useReferenceSize';
import { useI18n } from '../../i18n/useI18n';
import {
  estimateOutput,
  type OutputQuality,
} from '../../vision/pipeline/budget';
import { defaultBurstQuality } from '../../vision/pipeline/outputSize';
import type { DetectionDetail } from '../../vision/effects/detectionDetail';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { fieldClasses, labelClasses } from '../ui/fieldClasses';
import { Switch } from '../ui/Switch';
import { OutputSizeField } from './OutputSizeField';

export interface CombineControlsProps {
  count: number;
  unsupported: boolean;
  /** The size of the photo the pipeline aligns to, for the result-size line. */
  referenceSize: ReferenceSize;
  device: DeviceProfile;
  /** The settings the controls open with: the last ones combined with, or the defaults. */
  initial: BurstSettings;
  /** The size the controls open with: the one last chosen, or the device's choice. */
  initialSize: SizePreference;
  /** A size picked in the select, for the page to keep. */
  onChooseSize: (quality: OutputQuality) => void;
  onCombine: (quality: OutputQuality, movers: MoversChoice) => void;
}

/** A burst's settings, then its one primary action, which stays on screen while the grid scrolls. */
export function CombineControls({
  count,
  unsupported,
  referenceSize,
  device,
  initial,
  initialSize,
  onChooseSize,
  onCombine,
}: CombineControlsProps) {
  const { t, tCount } = useI18n();
  const [size, setSize] = useState<SizePreference>(initialSize);
  const quality = resolveQuality(
    size,
    defaultBurstQuality({
      source: photoSizeOrTypical(referenceSize),
      frameCount: count,
      budgetBytes: device.budgetBytes,
      requestedWorkers: device.poolSize,
    }),
  );
  const [mode, setMode] = useState<MoversMode>(initial.movers.mode);
  const [detail, setDetail] = useState<DetectionDetail>(initial.movers.detail);
  const [standing, setStanding] = useState<StandingPeople>(
    initial.movers.standing,
  );
  const [fill, setFill] = useState<UnseenFillChoice>(initial.movers.fill);
  const moversId = useId();
  const detailId = useId();
  const standingId = useId();
  const sizeLine = (): string => {
    if (referenceSize.kind === 'none') return t('picker.result_reading');
    if (referenceSize.kind === 'unreadable') return '';
    const estimate = estimateOutput({
      source: referenceSize.size,
      frameCount: count,
      budgetBytes: device.budgetBytes,
      quality,
      requestedWorkers: device.poolSize,
    });
    const size = t('picker.result_size', {
      width: estimate.width,
      height: estimate.height,
    });
    const notes = [
      ...(estimate.limited ? [t('picker.result_limited')] : []),
      ...(estimate.passes > 1
        ? [t('picker.result_passes', { count: estimate.passes })]
        : []),
    ];
    return notes.length === 0 ? size : `${size}. ${notes.join(' ')}`;
  };
  const modeNames: Record<MoversMode, string> = {
    classic: t('picker.movers_classic'),
    remove: t('picker.movers_remove'),
    blur: t('picker.movers_blur'),
  };
  const standingNames: Record<StandingPeople, string> = {
    keep: t('picker.standing_keep'),
    soft: t('picker.standing_soft'),
    strong: t('picker.standing_strong'),
  };
  const detailNames: Record<DetectionDetail, string> = {
    fast: t('picker.movers_detail_fast'),
    thorough: t('picker.movers_detail_thorough'),
  };

  return (
    <>
      <div className={cardClasses('p-4 sm:p-5')}>
        <OutputSizeField
          value={quality}
          line={sizeLine()}
          onChange={(chosen) => {
            setSize(chosen);
            onChooseSize(chosen);
          }}
        />
        <label htmlFor={moversId} className={labelClasses('mb-1.5 mt-4')}>
          {t('picker.movers')}
        </label>
        <div className="flex gap-2">
          <select
            id={moversId}
            data-testid="movers-select"
            value={mode}
            aria-describedby={`${moversId}-help`}
            onChange={(event) => setMode(event.target.value as MoversMode)}
            className={fieldClasses('flex-1')}
          >
            {MOVERS_MODES.map((value) => (
              <option key={value} value={value}>
                {modeNames[value]}
              </option>
            ))}
          </select>
          {mode !== 'classic' && (
            <select
              id={detailId}
              data-testid="movers-detail-select"
              aria-label={t('picker.movers_detail')}
              value={detail}
              onChange={(event) =>
                setDetail(event.target.value as DetectionDetail)
              }
              className={fieldClasses('flex-1')}
            >
              {DETECTION_DETAILS_IN_ORDER.map((value) => (
                <option key={value} value={value}>
                  {detailNames[value]}
                </option>
              ))}
            </select>
          )}
        </div>
        {mode === 'remove' && (
          <div className="mt-2">
            <Switch
              checked={fill === 'learned'}
              label={t('picker.learned_fill')}
              help={t('picker.learned_fill_help')}
              testId="learned-fill-toggle"
              onChange={(learned) => setFill(learned ? 'learned' : 'surround')}
            />
          </div>
        )}
        {mode === 'blur' && (
          <div className="mt-2">
            <label htmlFor={standingId} className={labelClasses('mb-1.5')}>
              {t('picker.standing')}
            </label>
            <select
              id={standingId}
              data-testid="standing-select"
              value={standing}
              onChange={(event) =>
                setStanding(event.target.value as StandingPeople)
              }
              className={fieldClasses()}
            >
              {STANDING_PEOPLE_IN_ORDER.map((value) => (
                <option key={value} value={value}>
                  {standingNames[value]}
                </option>
              ))}
            </select>
          </div>
        )}
        <p
          id={`${moversId}-help`}
          className="mt-1.5 text-xs text-muted-foreground"
        >
          {t('picker.movers_help')}
        </p>
      </div>
      <button
        type="button"
        data-testid="combine"
        disabled={unsupported}
        onClick={() => onCombine(quality, { mode, detail, standing, fill })}
        // Sticky in the picker's column, above what scrolls past it: WebKit otherwise may paint a native select over it.
        className={buttonClasses({
          className:
            'card-lift sticky z-10 bottom-[max(1rem,env(safe-area-inset-bottom))] w-full',
        })}
      >
        {tCount('picker.combine', count)}
      </button>
    </>
  );
}
