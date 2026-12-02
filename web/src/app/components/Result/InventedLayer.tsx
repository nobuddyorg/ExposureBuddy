'use client';

import { useLayoutEffect, useRef } from 'react';

import type { GrayImage } from '../../vision/types';
import { inventedPixels } from './inventedOverlay';

/** What the learned fill invented, outlined over the picture; taps go through to the picture, and the line among the controls says it. */
export function InventedLayer({ invented }: { invented: GrayImage }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (!context) return;
    const pixels = inventedPixels(invented) as Uint8ClampedArray<ArrayBuffer>;
    context.putImageData(
      new ImageData(pixels, invented.width, invented.height),
      0,
      0,
    );
  }, [invented]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="invented-overlay"
      width={invented.width}
      height={invented.height}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full rounded-xl"
    />
  );
}
