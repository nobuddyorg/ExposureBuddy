'use client';

import { useState } from 'react';

import {
  EMPTY_SCENE,
  KEEP_GHOSTS,
  maskGridSize,
  presetMask,
  type MaskPreset,
} from '../../../vision/stack/ghostMask';
import type { GrayImage, Size } from '../../../vision/types';
import {
  brushRadius,
  remember,
  type Brush,
  type BrushSize,
} from './brushModel';

export interface PaintOptions {
  /** The ghost mask the picture shows now. */
  readonly mask: GrayImage;
  /** The result's size, which the mask's grid follows. */
  readonly size: Size;
  /** Renders the picture with a new mask. */
  readonly onMask: (mask: GrayImage) => void;
}

export interface PaintController {
  /** Whether the picture takes strokes: only then does it stop scrolling and zooming under a finger. */
  readonly active: boolean;
  toggle: () => void;
  readonly brush: Brush;
  setBrush: (brush: Brush) => void;
  readonly brushSize: BrushSize;
  setBrushSize: (size: BrushSize) => void;
  readonly mask: GrayImage;
  /** The grid a stroke paints, and the brush on it: its radius in cells and the value it paints. */
  readonly grid: Size;
  readonly radius: number;
  readonly value: number;
  /** A finished stroke's mask, or a preset's: rendered, and the mask before it kept for Undo. */
  apply: (mask: GrayImage) => void;
  applyPreset: (preset: MaskPreset) => void;
  readonly canUndo: boolean;
  undo: () => void;
}

/** The paint mode's state: on or off, the brush, and the masks Undo goes back through. */
export function usePaint({
  mask,
  size,
  onMask,
}: PaintOptions): PaintController {
  const [active, setActive] = useState(false);
  const [brush, setBrush] = useState<Brush>('empty');
  const [brushSize, setBrushSize] = useState<BrushSize>('medium');
  const [earlier, setEarlier] = useState<readonly GrayImage[]>([]);
  const grid = maskGridSize(size);

  const apply = (next: GrayImage) => {
    setEarlier(remember(earlier, mask));
    onMask(next);
  };

  return {
    active,
    toggle: () => setActive(!active),
    brush,
    setBrush,
    brushSize,
    setBrushSize,
    mask,
    grid,
    radius: brushRadius(brushSize, grid),
    value: brush === 'keep' ? KEEP_GHOSTS : EMPTY_SCENE,
    apply,
    applyPreset: (preset) => apply(presetMask(grid, preset)),
    canUndo: earlier.length > 0,
    undo: () => {
      const previous = earlier.at(-1);
      if (!previous) return;
      setEarlier(earlier.slice(0, -1));
      onMask(previous);
    },
  };
}
