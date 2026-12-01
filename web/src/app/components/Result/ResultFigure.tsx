'use client';

import {
  useCallback,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import { useI18n } from '../../i18n/useI18n';
import type { RgbaImage, Size } from '../../vision/types';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import { CompareButton } from './CompareButton';
import { HOLD_DELAY_MS, type CompareController } from './useCompare';
import Viewer from './Viewer';

export interface ResultFigureProps {
  /** The canvas the screen draws on and exports from. */
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** What the canvas shows right now: the result, or the photo while comparing. */
  image: RgbaImage;
  /** The result's full size, which the canvas keeps while a smaller preview is stretched over it. */
  size: Size;
  /** Whether `image` is the full-size picture of the current settings; until it is, it is not opened full screen. */
  final: boolean;
  alt: string;
  compare: CompareController;
  /** Laid over the picture, under its buttons: the burst's paint surface while painting. */
  overlay?: ReactNode;
  /** The line under the picture; by default how to open it full screen and compare. */
  caption?: string;
}

/** The result's picture: pinned at the top while the controls scroll on a phone, held to compare, tapped (or its button pressed) for full screen. */
export function ResultFigure({
  canvasRef,
  image,
  size,
  final,
  alt,
  compare,
  overlay,
  caption,
}: ResultFigureProps) {
  const { t } = useI18n();
  const [viewing, setViewing] = useState(false);
  // When the press began; a release before the hold shows the photo is a tap.
  const pressedAt = useRef(Number.NEGATIVE_INFINITY);
  const close = useCallback(() => setViewing(false), []);

  const press = (event: PointerEvent) => {
    pressedAt.current = event.timeStamp;
    compare.hold(true);
  };
  const lift = (event: PointerEvent) => {
    compare.hold(false);
    if (final && event.timeStamp - pressedAt.current < HOLD_DELAY_MS)
      setViewing(true);
    pressedAt.current = Number.NEGATIVE_INFINITY;
  };
  const abandon = () => {
    compare.hold(false);
    pressedAt.current = Number.NEGATIVE_INFINITY;
  };

  return (
    // Sticky below the header on a phone too, with the page's background, so the controls scroll beneath the picture.
    <figure className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex flex-col items-center gap-2 bg-background pb-2 lg:top-24 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:pb-0">
      <div className="relative max-w-full">
        <canvas
          ref={canvasRef}
          data-testid="result-canvas"
          width={size.width}
          height={size.height}
          // eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role -- jsx-a11y counts every canvas as interactive; this one is a picture, and img is its role
          role="img"
          aria-label={alt}
          aria-busy={!final}
          style={{ aspectRatio: `${size.width} / ${size.height}` }}
          onPointerDown={press}
          onPointerUp={lift}
          onPointerCancel={abandon}
          onPointerLeave={abandon}
          onContextMenu={(event) => event.preventDefault()}
          // svh, not dvh: the phone's browser bar collapsing on scroll must not resize the picture; 45svh leaves the controls room beneath it.
          className="card-lift h-auto max-h-[45svh] w-auto max-w-full cursor-zoom-in touch-pan-y select-none rounded-xl bg-muted ring-1 ring-border lg:max-h-[calc(100svh-11rem)] [-webkit-touch-callout:none]"
        />
        {overlay}
        <IconButton
          data-testid="open-viewer"
          variant="secondary"
          aria-label={t('viewer.open')}
          title={t('viewer.open')}
          disabled={!final}
          onClick={() => setViewing(true)}
          className="absolute top-2 right-2 bg-card/90 backdrop-blur"
        >
          <Icon name="expand" />
        </IconButton>
        <CompareButton
          testId="compare-toggle"
          pressed={compare.toggled}
          onToggle={compare.toggle}
          className="absolute right-2 bottom-2 bg-card/90 backdrop-blur"
        />
      </div>
      <figcaption className="text-center text-xs text-muted-foreground">
        {caption ?? t('result.compare_hint')}
      </figcaption>
      {viewing && (
        <Viewer image={image} alt={alt} compare={compare} onClose={close} />
      )}
    </figure>
  );
}
