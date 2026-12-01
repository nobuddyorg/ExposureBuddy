// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  EMPTY_SCENE,
  GHOSTS_EVERYWHERE,
  KEEP_GHOSTS,
  presetMask,
} from '../../../vision/stack/ghostMask';
import type { GrayImage } from '../../../vision/types';
import { usePaint } from './usePaint';

const SIZE = { width: 400, height: 300 };
const GRID = { width: 100, height: 75 };

function renderPaint() {
  const onMask = vi.fn<(mask: GrayImage) => void>();
  const view = renderHook(
    ({ mask }) => usePaint({ mask, size: SIZE, onMask }),
    { initialProps: { mask: GHOSTS_EVERYWHERE } },
  );
  return { ...view, onMask };
}

describe('usePaint', () => {
  it('starts off, with a medium brush that empties the scene, on a grid of a quarter of the result', () => {
    const { result } = renderPaint();
    expect(result.current.active).toBe(false);
    expect(result.current.brush).toBe('empty');
    expect(result.current.value).toBe(EMPTY_SCENE);
    expect(result.current.brushSize).toBe('medium');
    expect(result.current.grid).toEqual(GRID);
    expect(result.current.radius).toBeCloseTo(6, 10);
    expect(result.current.mask).toBe(GHOSTS_EVERYWHERE);
    expect(result.current.canUndo).toBe(false);
  });

  it('switches on and off, and paints the ghosts back with the keep brush', () => {
    const { result } = renderPaint();
    act(() => result.current.toggle());
    expect(result.current.active).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.active).toBe(false);
    act(() => result.current.setBrush('keep'));
    expect(result.current.value).toBe(KEEP_GHOSTS);
    act(() => result.current.setBrushSize('large'));
    expect(result.current.radius).toBeCloseTo(12, 10);
  });

  it('hands every new mask on and keeps the one it replaced for Undo', () => {
    const { result, onMask, rerender } = renderPaint();
    act(() => result.current.applyPreset('top'));
    expect(onMask).toHaveBeenLastCalledWith(presetMask(GRID, 'top'));
    expect(result.current.canUndo).toBe(true);
    rerender({ mask: onMask.mock.lastCall?.[0] ?? GHOSTS_EVERYWHERE });

    act(() => result.current.undo());
    expect(onMask).toHaveBeenLastCalledWith(GHOSTS_EVERYWHERE);
    expect(result.current.canUndo).toBe(false);
  });

  it('leaves the mask alone when there is nothing to undo', () => {
    const { result, onMask } = renderPaint();
    act(() => result.current.undo());
    expect(onMask).not.toHaveBeenCalled();
  });
});
