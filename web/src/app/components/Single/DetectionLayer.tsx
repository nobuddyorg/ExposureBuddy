'use client';

import { useLayoutEffect, useRef, type PointerEvent } from 'react';

import type { FoundInstances } from '../../vision/effects/instanceMask';
import { instancesAt } from '../../vision/effects/peopleEdit';
import { toCell } from '../Result/Paint/brushModel';
import { detectionPixels } from './peopleOverlay';

export interface DetectionLayerProps {
  found: FoundInstances;
  excluded: readonly number[];
  /** A tap on an instance: it is left out, or brought back if it was. */
  onToggle: (index: number) => void;
}

/**
 * The detection laid over the picture: each instance outlined and numbered as the people list names it, and a tap on one toggles it.
 * Hidden from assistive technology: the list among the controls is the same thing, reachable by keyboard.
 */
export function DetectionLayer({
  found,
  excluded,
  onToggle,
}: DetectionLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (!context) return;
    const pixels = detectionPixels(
      found,
      excluded,
    ) as Uint8ClampedArray<ArrayBuffer>;
    context.putImageData(
      new ImageData(pixels, found.width, found.height),
      0,
      0,
    );
  }, [found, excluded]);

  const tap = (event: PointerEvent<HTMLCanvasElement>) => {
    // The first finger or the main mouse button; a right click toggles no one.
    if (!event.isPrimary || event.button !== 0) return;
    const under = instancesAt(
      found,
      toCell({
        point: { x: event.clientX, y: event.clientY },
        box: event.currentTarget.getBoundingClientRect(),
        grid: found,
      }),
    );
    if (under.length > 0) onToggle(under[0]);
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="people-surface"
        width={found.width}
        height={found.height}
        aria-hidden="true"
        onPointerUp={tap}
        onContextMenu={(event) => event.preventDefault()}
        className="absolute inset-0 h-full w-full cursor-pointer touch-pan-y select-none rounded-xl"
      />
      {found.instances.map(({ bounds }, index) => (
        <span
          key={index}
          aria-hidden="true"
          style={{
            left: `${((bounds.x + bounds.width / 2) / found.width) * 100}%`,
            top: `${(bounds.y / found.height) * 100}%`,
          }}
          className="pointer-events-none absolute -translate-x-1/2 rounded-full bg-card/90 px-1.5 text-xs font-semibold text-foreground ring-1 ring-border"
        >
          {index + 1}
        </span>
      ))}
    </>
  );
}
