'use client';

import { useState } from 'react';

import type { ShotDate } from '../../exposure/exifDate';
import type { SingleResult as Result } from '../../exposure/runSingle';
import { useI18n } from '../../i18n/useI18n';
import { useLeaveWarning } from '../../useLeaveWarning';
import {
  toggleInstance,
  type PeopleEdit,
} from '../../vision/effects/peopleEdit';
import { ActionRow } from '../Result/ActionRow';
import { AdjustPanel } from '../Result/AdjustPanel';
import { PaintSurface } from '../Result/Paint/PaintSurface';
import { usePaint } from '../Result/Paint/usePaint';
import { ResultFigure } from '../Result/ResultFigure';
import { ParamSlider } from '../Result/ParamSlider';
import { useCanvasImage } from '../Result/useCanvasImage';
import { useCompare } from '../Result/useCompare';
import { useExport, type ExportStatus } from '../Result/useExport';
import { useLiveRender } from '../Result/useLiveRender';
import { cardClasses } from '../ui/cardClasses';
import { DetectionLayer } from './DetectionLayer';
import { EffectSelect } from './EffectSelect';
import { PeoplePanel } from './PeoplePanel';
import { paintedTint } from './peopleOverlay';

export interface SingleResultProps {
  result: Result;
  /** Back to the picker with the same photos and settings; the page disposes the result. */
  onChangeSettings: () => void;
  /** Back to an empty picker; the page disposes the result. */
  onNewPhotos: () => void;
  /** When the photo was taken, for the saved image. */
  shotDate: ShotDate;
}

const PERCENT = 100;
const FULL_TURN = 359;

/** The result screen of the single-photo mode: the photo on a canvas, the effect and its sliders, who it covers, compare, save and share. */
export default function SingleResult({
  result,
  onChangeSettings,
  onNewPhotos,
  shotDate,
}: SingleResultProps): React.JSX.Element {
  const { t } = useI18n();
  const render = useLiveRender(result);
  const compare = useCompare(result);
  const shown = (compare.comparing && compare.reference) || render.image;
  const showingOriginal = shown !== render.image;
  // Nothing is being drawn once it failed; the message below says why.
  const drawing = render.error === '' ? t('result.rendering') : '';
  const size = { width: result.width, height: result.height };
  const canvasRef = useCanvasImage(shown, size);
  const exporter = useExport(canvasRef, { picture: render.image, shotDate });
  // Nothing is kept between visits, so an unsaved result is lost on leaving.
  useLeaveWarning(!exporter.exported);

  const { params } = render;
  const hasDirection = params.effect === 'motion' || params.effect === 'smear';

  const { people } = result;
  const [showingPeople, setShowingPeople] = useState(false);
  const setPeople = (edit: PeopleEdit) =>
    render.setParams({ ...params, people: edit });
  // The brush paints a grid over the photo at the size the people were found at, not the output's.
  const paint = usePaint({
    mask: params.people.painted,
    size: { width: people.width, height: people.height },
    onMask: (painted) => setPeople({ ...params.people, painted }),
  });
  const painting = paint.active && !compare.comparing;
  const showing = showingPeople && !compare.comparing;
  const caption = (): string | undefined => {
    if (painting) return t('result.paint_caption');
    if (showing) return t('single.people_caption');
    return undefined;
  };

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

  return (
    <section
      data-testid="single-result"
      className="fade-up space-y-5 lg:mx-[calc(50%-50vw+1rem)] lg:grid lg:grid-cols-[fit-content(calc(100%-24.5rem))_22rem] lg:grid-rows-[auto_1fr] lg:items-start lg:justify-center lg:gap-x-10 lg:gap-y-5 lg:space-y-0"
    >
      <div className="space-y-1 lg:col-start-2 lg:row-start-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {t('single.title')}
        </h1>
        <p data-testid="result-stats" className="text-sm text-muted-foreground">
          {t('single.stats', { width: result.width, height: result.height })}
        </p>
      </div>

      <ResultFigure
        canvasRef={canvasRef}
        image={shown}
        size={size}
        final={render.final}
        alt={showingOriginal ? t('result.single_alt') : t('single.alt')}
        compare={compare}
        overlay={
          <>
            {showing && (
              <DetectionLayer
                found={people}
                excluded={params.people.excluded}
                onToggle={(index) =>
                  setPeople(toggleInstance(params.people, index))
                }
              />
            )}
            {painting && (
              <PaintSurface
                mask={paint.mask}
                grid={paint.grid}
                radius={paint.radius}
                value={paint.value}
                tint={paintedTint}
                onStroke={paint.apply}
              />
            )}
          </>
        }
        caption={caption()}
      />

      <div className="under-figure space-y-4 lg:col-start-2 lg:row-start-2">
        <AdjustPanel>
          <div className="space-y-4">
            <div className={cardClasses('space-y-1 p-4 sm:p-5')}>
              <EffectSelect
                value={params.effect}
                disabled={compare.comparing}
                onChange={(effect) => render.setParams({ ...params, effect })}
              />
              <ParamSlider
                testId="strength-slider"
                label={t('single.strength')}
                help={t('single.strength_help')}
                infoLabel={t('result.info', { name: t('single.strength') })}
                unit="%"
                value={Math.round(params.strength * PERCENT)}
                max={PERCENT}
                disabled={compare.comparing}
                onChange={(value) =>
                  render.setParams({ ...params, strength: value / PERCENT })
                }
              />
              <ParamSlider
                testId="grow-slider"
                label={t('single.grow')}
                help={t('single.grow_help')}
                infoLabel={t('result.info', { name: t('single.grow') })}
                unit="%"
                value={Math.round(params.grow * PERCENT)}
                max={PERCENT}
                disabled={compare.comparing}
                onChange={(value) =>
                  render.setParams({ ...params, grow: value / PERCENT })
                }
              />
              {hasDirection && (
                <ParamSlider
                  testId="angle-slider"
                  label={t('single.angle')}
                  help={t('single.angle_help')}
                  infoLabel={t('result.info', { name: t('single.angle') })}
                  unit="°"
                  value={params.angle}
                  max={FULL_TURN}
                  disabled={compare.comparing}
                  onChange={(angle) => render.setParams({ ...params, angle })}
                />
              )}
            </div>
            <PeoplePanel
              found={people}
              excluded={params.people.excluded}
              onToggle={(index) =>
                setPeople(toggleInstance(params.people, index))
              }
              showing={showingPeople}
              onShowingChange={setShowingPeople}
              paint={paint}
              disabled={compare.comparing}
            />
          </div>
        </AdjustPanel>
        <ActionRow
          shareSupported={exporter.shareSupported}
          exportable={!compare.comparing && render.final}
          onDownload={() => void exporter.download()}
          onShare={() => void exporter.share(t('single.title'))}
          onChangeSettings={onChangeSettings}
          onNewPhotos={onNewPhotos}
        />
        <p
          role="status"
          data-testid="export-status"
          className="min-h-5 text-sm text-muted-foreground"
        >
          {render.final ? statusText(exporter.status) : drawing}
        </p>
        {render.error !== '' && (
          <p role="alert" className="text-sm text-foreground">
            {t('errors.unknown', { message: render.error })}
          </p>
        )}
      </div>
    </section>
  );
}
