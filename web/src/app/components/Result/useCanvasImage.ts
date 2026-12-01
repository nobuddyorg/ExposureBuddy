'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

import type { RgbaImage, Size } from '../../vision/types';

// The buffer is the worker's transferred copy, so it can back the ImageData without another copy.
const imageDataOf = (image: RgbaImage) =>
  new ImageData(
    image.data as Uint8ClampedArray<ArrayBuffer>,
    image.width,
    image.height,
  );

/** `image` stretched over the whole of a `size` canvas, through a canvas of its own size. */
function drawStretched(
  context: CanvasRenderingContext2D,
  image: RgbaImage,
  size: Size,
): void {
  const source = document.createElement('canvas');
  source.width = image.width;
  source.height = image.height;
  const sourceContext = source.getContext('2d');
  if (!sourceContext) return;
  sourceContext.putImageData(imageDataOf(image), 0, 0);
  context.drawImage(source, 0, 0, size.width, size.height);
}

/**
 * Owns the canvas ref and draws `image` onto it whenever a new one arrives, nothing is drawn for `null`. The canvas keeps `size`,
 * the image's own by default: a smaller image, a preview, is stretched over it, so the layout never moves.
 */
export function useCanvasImage(
  image: RgbaImage | null,
  size?: Size,
): RefObject<HTMLCanvasElement | null> {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const width = size?.width;
  const height = size?.height;

  // A layout effect: a canvas that enters the page is drawn in the same commit, so it is never seen empty.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!image || !canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const target = {
      width: width ?? image.width,
      height: height ?? image.height,
    };
    canvas.width = target.width;
    canvas.height = target.height;
    if (image.width === target.width && image.height === target.height)
      context.putImageData(imageDataOf(image), 0, 0);
    else drawStretched(context, image, target);
  }, [image, width, height]);

  return canvasRef;
}
