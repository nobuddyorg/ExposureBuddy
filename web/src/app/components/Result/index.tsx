'use client';

import { useState } from 'react';

import type { ShotDate } from '../../exposure/exifDate';
import type { ExposureResult } from '../../exposure/runPipeline';
import { useI18n } from '../../i18n/useI18n';
import { useLeaveWarning } from '../../useLeaveWarning';
import type { AlignmentStatus } from '../../vision/types';
import { ActionRow } from './ActionRow';
import { AdjustPanel } from './AdjustPanel';
import { InventedLayer } from './InventedLayer';
import { overlayPixels } from './Paint/brushModel';
import { PaintPanel } from './Paint/PaintPanel';
import { PaintSurface } from './Paint/PaintSurface';
import { usePaint } from './Paint/usePaint';
import { ResultFigure } from './ResultFigure';
import { SliderPanel } from './SliderPanel';
import { UnseenReport } from './UnseenReport';
import {
  sliderMax,
  toCompositeParams,
  toSliderValues,
  type SliderName,
} from './sliderValues';
import { useCanvasImage } from './useCanvasImage';
import { useCompare } from './useCompare';
import { useExport, type ExportStatus } from './useExport';
import { useLiveRender } from './useLiveRender';

export interface ResultProps {
  result: ExposureResult;
  /** How many photos were picked, for the stats line. */
  totalCount: number;
  /** Back to the picker with the same photos and settings; the page disposes the result. */
  onChangeSettings: () => void;
  /** Back to an empty picker; the page disposes the result. */
  onNewPhotos: () => void;
  /** When the reference photo was taken, for the saved image. */
  shotDate: ShotDate;
}

/** The result screen: the composite on a canvas, the three sliders, the ghost brush, compare, save, share, and the ways back to the picker. */
export default function Result({
  result,
  totalCount,
  onChangeSettings,
  onNewPhotos,
  shotDate,
}: ResultProps): React.JSX.Element {
  const { t, tCount } = useI18n();
  const composite = useLiveRender(result);
  const compare = useCompare(result);
  const shown = (compare.comparing && compare.reference) || composite.image;
  const showingReference = shown !== composite.image;
  // Nothing is being drawn once it failed; the message below says why.
  const drawing = composite.error === '' ? t('result.rendering') : '';
  const size = { width: result.width, height: result.height };
  const canvasRef = useCanvasImage(shown, size);
  const exporter = useExport(canvasRef, { picture: composite.image, shotDate });
  // Nothing is kept between visits, so an unsaved result is lost on leaving.
  useLeaveWarning(!exporter.exported);

  const paint = usePaint({
    mask: composite.params.ghostMask,
    size,
    onMask: (ghostMask) =>
      composite.setParams({ ...composite.params, ghostMask }),
  });
  const painting = paint.active && !compare.comparing;
  const [showInvented, setShowInvented] = useState(false);
  const { fill } = result;

  const sliders = toSliderValues(composite.params);
  const setSlider = (name: SliderName, value: number) =>
    composite.setParams(
      toCompositeParams({ ...sliders, [name]: value }, composite.params),
    );

  const statusText = (status: ExportStatus): string => {
    switch (status.kind) {
      case 'saved':
        return t('result.saved', { name: status.name });
      case 'share_failed':
        return t('result.share_failed');
      case 'failed':
        return t('errors.unknown', { message: status.message });
      default:
        return '';
    }
  };

  const countOf = (status: AlignmentStatus) =>
    result.frames.filter((frame) => frame.status === status).length;
  const skippedCount = countOf('skipped');
  const blurredCount = countOf('blurred');
  const unreadableCount = countOf('unreadable');
  const longEdge = Math.max(result.width, result.height);

  return (
    // Phone: one column. Desktop: the image beside the title, sliders and actions over the window's whole width, the pair centred so no gap opens around a portrait photo.
    <section className="fade-up space-y-5 lg:mx-[calc(50%-50vw+1rem)] lg:grid lg:grid-cols-[fit-content(calc(100%-24.5rem))_22rem] lg:grid-rows-[auto_1fr] lg:items-start lg:justify-center lg:gap-x-10 lg:gap-y-5 lg:space-y-0">
      <div className="space-y-1 lg:col-start-2 lg:row-start-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {t('result.title')}
        </h1>
        <p data-testid="result-stats" className="text-sm text-muted-foreground">
          {t('result.stats', {
            aligned: result.alignedCount,
            total: totalCount,
            width: result.width,
            height: result.height,
          })}
        </p>
        {skippedCount > 0 && (
          <p
            data-testid="result-skipped"
            className="pt-1 text-sm text-foreground"
          >
            {tCount('result.skipped', skippedCount)}
          </p>
        )}
        {blurredCount > 0 && (
          <p
            data-testid="result-blurred"
            className="pt-1 text-sm text-foreground"
          >
            {tCount('result.blurred', blurredCount)}
          </p>
        )}
        {unreadableCount > 0 && (
          <p
            data-testid="result-unreadable"
            className="pt-1 text-sm text-foreground"
          >
            {tCount('result.unreadable', unreadableCount)}
          </p>
        )}
        <UnseenReport
          share={result.unseenShare}
          fill={fill}
          showInvented={showInvented}
          onShowInvented={setShowInvented}
        />
      </div>

      <ResultFigure
        canvasRef={canvasRef}
        image={shown}
        size={size}
        final={composite.final}
        alt={showingReference ? t('result.single_alt') : t('result.alt')}
        compare={compare}
        overlay={
          painting ? (
            <PaintSurface
              mask={paint.mask}
              grid={paint.grid}
              radius={paint.radius}
              value={paint.value}
              tint={overlayPixels}
              onStroke={paint.apply}
            />
          ) : (
            showInvented &&
            !showingReference &&
            fill.kind === 'learned' && (
              <InventedLayer invented={fill.invented} />
            )
          )
        }
        caption={painting ? t('result.paint_caption') : undefined}
      />

      <div className="under-figure space-y-4 lg:col-start-2 lg:row-start-2">
        <AdjustPanel>
          <div className="space-y-4">
            <SliderPanel
              values={sliders}
              background={composite.params.background}
              max={sliderMax(longEdge)}
              disabled={compare.comparing}
              onChange={setSlider}
              onBackgroundChange={(background) =>
                composite.setParams({ ...composite.params, background })
              }
              trailed={result.trailedMovers}
              trails={composite.params.trails}
              onTrailsChange={(trails) =>
                composite.setParams({ ...composite.params, trails })
              }
            />
            <PaintPanel paint={paint} disabled={compare.comparing} />
          </div>
        </AdjustPanel>
        <ActionRow
          shareSupported={exporter.shareSupported}
          exportable={!compare.comparing && composite.final}
          onDownload={() => void exporter.download()}
          onShare={() => void exporter.share(t('result.title'))}
          onChangeSettings={onChangeSettings}
          onNewPhotos={onNewPhotos}
        />
        <p
          role="status"
          data-testid="export-status"
          className="min-h-5 text-sm text-muted-foreground"
        >
          {composite.final ? statusText(exporter.status) : drawing}
        </p>
        {composite.error !== '' && (
          <p role="alert" className="text-sm text-foreground">
            {t('errors.unknown', { message: composite.error })}
          </p>
        )}
      </div>
    </section>
  );
}
