'use client';

import { useLayoutEffect, useRef, type PointerEvent } from 'react';

import { paintStroke } from '../../../vision/image/brush';
import { stretchMask } from '../../../vision/stack/ghostMask';
import type { GrayImage, Point, Size } from '../../../vision/types';
import { toCell } from './brushModel';

export interface PaintSurfaceProps {
  /** The mask the picture shows now, drawn as a tint while no stroke is under way. */
  mask: GrayImage;
  /** The grid a stroke paints, and the brush: its radius in cells and the value it paints. */
  grid: Size;
  radius: number;
  value: number;
  /** The tint that shows a mask over the picture, one RGBA pixel per cell. */
  tint: (mask: GrayImage) => Uint8ClampedArray;
  /** A finished stroke: the whole mask with it painted in. */
  onStroke: (mask: GrayImage) => void;
}

interface Stroke {
  readonly pointerId: number;
  readonly draft: GrayImage;
  last: Point;
}

function drawMask(
  canvas: HTMLCanvasElement | null,
  mask: GrayImage,
  tint: PaintSurfaceProps['tint'],
): void {
  const context = canvas?.getContext('2d');
  if (!context) return;
  const pixels = tint(mask) as Uint8ClampedArray<ArrayBuffer>;
  context.putImageData(new ImageData(pixels, mask.width, mask.height), 0, 0);
}

/**
 * A layer over the picture that takes strokes from one finger or the mouse; it alone stops the page scrolling and zooming under them.
 * A stroke paints a copy of the mask, tinted as it goes, and hands it on when the finger lifts; the picture renders once per stroke.
 */
export function PaintSurface({
  mask,
  grid,
  radius,
  value,
  tint,
  onStroke,
}: PaintSurfaceProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<Stroke | null>(null);

  const { width, height } = grid;

  // By the grid's numbers, not its object: a new render of the screen must not draw the mask over a stroke under way.
  useLayoutEffect(() => {
    drawMask(canvasRef.current, stretchMask(mask, { width, height }), tint);
  }, [mask, width, height, tint]);

  const cellOf = (event: PointerEvent<HTMLCanvasElement>) =>
    toCell({
      point: { x: event.clientX, y: event.clientY },
      box: event.currentTarget.getBoundingClientRect(),
      grid,
    });

  const paintTo = (current: Stroke, point: Point) => {
    paintStroke(current.draft, {
      from: current.last,
      to: point,
      radius,
      value,
    });
    current.last = point;
    drawMask(canvasRef.current, current.draft, tint);
  };

  const begin = (event: PointerEvent<HTMLCanvasElement>) => {
    // A second finger is a pinch the page may not take here, and never a second stroke.
    if (!event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = cellOf(event);
    stroke.current = {
      pointerId: event.pointerId,
      draft: stretchMask(mask, grid),
      last: point,
    };
    paintTo(stroke.current, point);
  };
  const extend = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = stroke.current;
    if (current?.pointerId !== event.pointerId) return;
    paintTo(current, cellOf(event));
  };
  const end = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = stroke.current;
    if (current?.pointerId !== event.pointerId) return;
    stroke.current = null;
    onStroke(current.draft);
  };

  return (
    <canvas
      ref={canvasRef}
      data-testid="paint-surface"
      width={grid.width}
      height={grid.height}
      // The tint only shows what the picture beneath already shows; the presets are the keyboard's way to the same masks.
      aria-hidden="true"
      onPointerDown={begin}
      onPointerMove={extend}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(event) => event.preventDefault()}
      className="absolute inset-0 h-full w-full cursor-crosshair touch-none select-none rounded-xl"
    />
  );
}
