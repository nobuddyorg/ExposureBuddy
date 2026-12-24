'use client';

import { useEffect, useId, useRef, type ChangeEvent } from 'react';

import type { DeviceProfile } from '../../exposure/deviceProfile';
import {
  MIN_PHOTOS,
  type PickedPhoto,
  type PickerNotice,
} from '../../exposure/pickedPhotos';
import type { SizePreference } from '../../exposure/sizePreference';
import type { ReferenceSize } from '../../exposure/useReferenceSize';
import { useI18n } from '../../i18n/useI18n';
import type { DetectionDetail } from '../../vision/effects/detectionDetail';
import type { BurstSettings, MoversChoice } from '../../exposure/moversChoice';
import type { OutputQuality } from '../../vision/pipeline/budget';
import { buttonClasses } from '../ui/buttonClasses';
import { cardClasses } from '../ui/cardClasses';
import { CombineControls } from './CombineControls';
import { PhotoGrid } from './PhotoGrid';
import { SinglePhotoCard } from './SinglePhotoCard';
import { PickerNotice as NoticeRegion } from './PickerNotice';
import { Tips } from './Tips';
import { useDropzone } from './useDropzone';

export interface PhotoPickerProps {
  photos: readonly PickedPhoto[];
  /** Where in `photos` the one the others align to sits. */
  reference: number;
  notice: PickerNotice | null;
  /** The browser lacks what the pipeline needs; picking still works, combining does not. */
  unsupported: boolean;
  /** The size of the photo the pipeline aligns to, for the result-size line. */
  referenceSize: ReferenceSize;
  device: DeviceProfile;
  /** What the burst's settings open with. */
  initialSettings: BurstSettings;
  /** What the single-photo card's detail opens with. */
  initialDetail: DetectionDetail;
  /** What the output size opens with, for a burst and for one photo alike. */
  initialSize: SizePreference;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onChooseReference: (id: string) => void;
  onClear: () => void;
  /** A size picked in either select, for the page to keep. */
  onChooseSize: (quality: OutputQuality) => void;
  onCombine: (quality: OutputQuality, movers: MoversChoice) => void;
  /** Turns the people in the one picked photo into an effect; offered only while exactly one photo is picked. */
  onSinglePhoto: (detail: DetectionDetail, quality: OutputQuality) => void;
}

// A stack of three frames, drawn like ui/Icon's set: 24px grid, stroked in the current colour.
function BurstIllustration() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-8 w-8"
    >
      <path d="M7 8h11a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <path d="M4 15V6a1 1 0 0 1 1-1h10" />
      <path d="M6 16l3.5-3.5 2.5 2.5 2-2 5 5" />
      <path d="M14.5 11.5h.01" />
    </svg>
  );
}

/** The first screen: a burst or one photo is picked here, checked over, and the matching mode started. */
export default function PhotoPicker({
  photos,
  reference,
  notice,
  unsupported,
  referenceSize,
  device,
  initialSettings,
  initialDetail,
  initialSize,
  onAdd,
  onRemove,
  onChooseReference,
  onClear,
  onChooseSize,
  onCombine,
  onSinglePhoto,
}: PhotoPickerProps) {
  const { t, tCount } = useI18n();
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  const { dragging, handlers } = useDropzone(onAdd);
  const hasPhotos = photos.length > 0;
  // One photo has no burst to combine and nobody to align: it gets the single-photo card instead.
  const isSinglePhoto = photos.length === 1;
  const isBurst = photos.length >= MIN_PHOTOS;

  const pickButton = useRef<HTMLButtonElement>(null);
  const hadPhotos = useRef(hasPhotos);
  useEffect(() => {
    if (hadPhotos.current === hasPhotos) return;
    hadPhotos.current = hasPhotos;
    // The empty and the filled picker swap their buttons: a focus that went with one of them would start over at the page's top.
    if (document.activeElement === document.body)
      pickButton.current?.focus({ preventScroll: true });
  }, [hasPhotos]);

  const openChooser = () => input.current?.click();
  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // Cleared so picking the same files again, after a clear, fires change again.
    event.target.value = '';
    if (files.length > 0) onAdd(files);
  };

  return (
    <div className="fade-up mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-4xl">
        {t('app.tagline')}
      </h1>

      <section
        data-testid="photo-dropzone"
        data-dragging={dragging}
        aria-labelledby={titleId}
        {...handlers}
        className={cardClasses(
          `transition-[box-shadow,background-color] ${
            dragging ? 'bg-muted ring-2 ring-accent!' : ''
          }`,
        )}
      >
        <input
          ref={input}
          type="file"
          multiple
          accept="image/*"
          data-testid="photo-input"
          aria-label={t('picker.choose')}
          tabIndex={-1}
          onChange={onInputChange}
          className="sr-only"
        />
        {hasPhotos ? (
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div>
                <h2 id={titleId} className="font-display text-lg font-semibold">
                  {t('picker.title_selected')}
                </h2>
                <p
                  data-testid="photo-count"
                  className="text-sm text-muted-foreground"
                >
                  {tCount('picker.count', photos.length)}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  ref={pickButton}
                  type="button"
                  data-testid="pick-photos"
                  onClick={openChooser}
                  className={buttonClasses({ variant: 'secondary' })}
                >
                  {t('picker.add_more')}
                </button>
                <button
                  type="button"
                  data-testid="clear-photos"
                  onClick={onClear}
                  className={buttonClasses({ variant: 'ghost' })}
                >
                  {t('picker.clear')}
                </button>
              </div>
            </div>
            <PhotoGrid
              photos={photos}
              reference={reference}
              onRemove={onRemove}
              onChooseReference={onChooseReference}
            />
            {isBurst && (
              <p
                data-testid="reference-hint"
                className="text-sm text-muted-foreground"
              >
                {t('picker.reference_hint')}
              </p>
            )}
            <p className="hidden text-center text-xs text-muted-foreground sm:block">
              {t('picker.drop_hint')}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 px-5 py-10 text-center sm:py-14">
            <div className="grid h-16 w-16 place-items-center rounded-full bg-muted text-accent">
              <BurstIllustration />
            </div>
            <div className="space-y-2">
              <h2
                id={titleId}
                className="font-display text-xl font-semibold sm:text-2xl"
              >
                {t('picker.title')}
              </h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground sm:text-base">
                {t('picker.subtitle')}
              </p>
            </div>
            <button
              ref={pickButton}
              type="button"
              data-testid="pick-photos"
              onClick={openChooser}
              className={buttonClasses({ className: 'w-full sm:w-auto' })}
            >
              {t('picker.choose')}
            </button>
            <p className="hidden text-xs text-muted-foreground sm:block">
              {t('picker.drop_hint')}
            </p>
          </div>
        )}
      </section>

      <NoticeRegion notice={notice} unsupported={unsupported} />

      {isSinglePhoto && (
        <SinglePhotoCard
          unsupported={unsupported}
          photoSize={referenceSize}
          device={device}
          initialDetail={initialDetail}
          initialSize={initialSize}
          onChooseSize={onChooseSize}
          onStart={onSinglePhoto}
        />
      )}
      {isBurst && (
        <CombineControls
          count={photos.length}
          unsupported={unsupported}
          referenceSize={referenceSize}
          device={device}
          initial={initialSettings}
          initialSize={initialSize}
          onChooseSize={onChooseSize}
          onCombine={onCombine}
        />
      )}

      <Tips />
    </div>
  );
}
