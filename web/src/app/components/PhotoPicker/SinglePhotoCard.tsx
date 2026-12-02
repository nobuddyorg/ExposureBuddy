'use client';

import { useId, useState } from 'react';

import type { DeviceProfile } from '../../exposure/deviceProfile';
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
  DETECTION_DETAILS,
  type DetectionDetail,
} from '../../vision/effects/detectionDetail';
import type { OutputQuality } from '../../vision/pipeline/budget';
import {
  defaultSingleQuality,
  singleOutput,
} from '../../vision/pipeline/outputSize';
import { fieldClasses, labelClasses } from '../ui/fieldClasses';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { OutputSizeField } from './OutputSizeField';

export interface SinglePhotoCardProps {
  unsupported: boolean;
  /** The size of the one photo, for the result-size line. */
  photoSize: ReferenceSize;
  device: DeviceProfile;
  /** The detail the card opens with: the last one used, or the default. */
  initialDetail: DetectionDetail;
  /** The size the card opens with: the one last chosen, or the device's choice. */
  initialSize: SizePreference;
  /** A size picked in the select, for the page to keep. */
  onChooseSize: (quality: OutputQuality) => void;
  onStart: (detail: DetectionDetail, quality: OutputQuality) => void;
}

/** Offered when exactly one photo is picked: a burst needs two, but one photo can still lose its people to an effect. */
export function SinglePhotoCard({
  unsupported,
  photoSize,
  device,
  initialDetail,
  initialSize,
  onChooseSize,
  onStart,
}: SinglePhotoCardProps) {
  const { t } = useI18n();
  const titleId = useId();
  const noteId = useId();
  const detailId = useId();
  const detailNames: Record<DetectionDetail, string> = {
    fast: t('picker.single_detail_fast'),
    thorough: t('picker.single_detail_thorough'),
  };
  const [detail, setDetail] = useState<DetectionDetail>(initialDetail);
  const [size, setSize] = useState<SizePreference>(initialSize);
  const source = photoSizeOrTypical(photoSize);
  const { budgetBytes } = device;
  const quality = resolveQuality(
    size,
    defaultSingleQuality({ source, budgetBytes }),
  );
  const sizeLine = (): string => {
    if (photoSize.kind === 'none') return t('picker.result_reading');
    if (photoSize.kind === 'unreadable') return '';
    const output = singleOutput({ source, budgetBytes, quality });
    const line = t('picker.result_size', {
      width: output.width,
      height: output.height,
    });
    return output.limited ? `${line}. ${t('picker.single_limited')}` : line;
  };

  return (
    <section
      data-testid="single-photo-card"
      aria-labelledby={titleId}
      className={cardClasses('flex flex-col gap-3 p-4 sm:p-5')}
    >
      <h2 id={titleId} className="font-display text-lg font-semibold">
        {t('picker.single_title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('picker.single_body')}</p>
      <div className="space-y-1">
        <label htmlFor={detailId} className={labelClasses()}>
          {t('picker.single_detail')}
        </label>
        <select
          id={detailId}
          value={detail}
          data-testid="detail-select"
          aria-describedby={`${detailId}-help`}
          onChange={(event) => setDetail(event.target.value as DetectionDetail)}
          className={fieldClasses()}
        >
          {DETECTION_DETAILS.map((value) => (
            <option key={value} value={value}>
              {detailNames[value]}
            </option>
          ))}
        </select>
        <p id={`${detailId}-help`} className="text-xs text-muted-foreground">
          {t('picker.single_detail_help')}
        </p>
      </div>
      <OutputSizeField
        value={quality}
        line={sizeLine()}
        onChange={(chosen) => {
          setSize(chosen);
          onChooseSize(chosen);
        }}
      />
      <button
        type="button"
        data-testid="single-photo"
        disabled={unsupported}
        aria-describedby={noteId}
        onClick={() => onStart(detail, quality)}
        className={buttonClasses({
          className: 'w-full sm:w-auto sm:self-start',
        })}
      >
        {t('picker.single_action')}
      </button>
      <p id={noteId} className="text-xs text-muted-foreground">
        {t('picker.single_note')}
      </p>
    </section>
  );
}
