'use client';

import { useId, useRef } from 'react';

import { useI18n } from '../../../i18n/useI18n';
import type { RgbaImage } from '../../../vision/types';
import { Portal } from '../../ui/Dialog/Portal';
import { useEscapeToClose } from '../../ui/Dialog/useEscapeToClose';
import { useFocusTrap } from '../../ui/Dialog/useFocusTrap';
import { useInertBackground } from '../../ui/Dialog/useInertBackground';
import { useLockBodyScroll } from '../../ui/Dialog/useLockBodyScroll';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { CompareButton } from '../CompareButton';
import { useCanvasImage } from '../useCanvasImage';
import { usePanZoom } from './usePanZoom';
import { zoomPercent } from './zoomView';

export interface ViewerProps {
  /** The picture the result screen shows right now: drawn again here, never rendered again. */
  image: RgbaImage;
  alt: string;
  compare: { readonly toggled: boolean; toggle: () => void };
  onClose: () => void;
}

const TOOL_CLASSES = 'aria-disabled:opacity-50';

/** The picture full screen, to judge sharpness: zoom up to 100 % by pinch, wheel, buttons or keys, drag to move, compare, close. */
export default function Viewer({ image, alt, compare, onClose }: ViewerProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const canvasRef = useCanvasImage(image);
  const { stageRef, pointerHandlers, view, ...panZoom } = usePanZoom(image);
  useLockBodyScroll(true);
  useEscapeToClose(true, onClose);
  useInertBackground(true);
  useFocusTrap(true, panelRef);

  return (
    <Portal>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('viewer.title')}
        aria-describedby={hintId}
        data-testid="viewer"
        className="fixed inset-0 z-modal flex flex-col bg-background pt-[env(safe-area-inset-top)] text-foreground"
      >
        <div className="flex items-center gap-1 border-b border-border px-2 py-1">
          {/* aria-disabled, not disabled: a button that disables itself under the focus would drop the focus to the page. */}
          <IconButton
            data-testid="viewer-zoom-out"
            aria-label={t('viewer.zoom_out')}
            title={t('viewer.zoom_out')}
            aria-keyshortcuts="-"
            aria-disabled={!panZoom.canZoomOut}
            onClick={panZoom.zoomOut}
            className={TOOL_CLASSES}
          >
            <Icon name="zoomOut" />
          </IconButton>
          <output
            data-testid="viewer-zoom"
            className="min-w-14 text-center text-sm tabular-nums"
          >
            {t('viewer.percent', { percent: zoomPercent(view) })}
          </output>
          <IconButton
            data-testid="viewer-zoom-in"
            aria-label={t('viewer.zoom_in')}
            title={t('viewer.zoom_in')}
            aria-keyshortcuts="+"
            aria-disabled={!panZoom.canZoomIn}
            onClick={panZoom.zoomIn}
            className={TOOL_CLASSES}
          >
            <Icon name="zoomIn" />
          </IconButton>
          <IconButton
            data-testid="viewer-fit"
            aria-label={t('viewer.fit')}
            title={t('viewer.fit')}
            aria-keyshortcuts="0"
            onClick={panZoom.fit}
          >
            <Icon name="fit" />
          </IconButton>
          <CompareButton
            testId="viewer-compare"
            pressed={compare.toggled}
            onToggle={compare.toggle}
            className="ml-1"
          />
          <IconButton
            data-testid="viewer-close"
            aria-label={t('viewer.close')}
            title={t('viewer.close')}
            aria-keyshortcuts="Escape"
            onClick={onClose}
            className="ml-auto"
          >
            <Icon name="close" />
          </IconButton>
        </div>
        <div
          ref={stageRef}
          data-testid="viewer-stage"
          {...pointerHandlers}
          className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-muted select-none active:cursor-grabbing"
        >
          <canvas
            ref={canvasRef}
            data-testid="viewer-canvas"
            width={image.width}
            height={image.height}
            // eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role -- jsx-a11y counts every canvas as interactive; this one is a picture, and img is its role
            role="img"
            aria-label={alt}
            style={{
              width: image.width,
              height: image.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
            className="absolute top-0 left-0 max-w-none origin-top-left"
          />
        </div>
        <p
          id={hintId}
          className="px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-xs text-muted-foreground"
        >
          {t('viewer.hint')}
        </p>
      </div>
    </Portal>
  );
}
