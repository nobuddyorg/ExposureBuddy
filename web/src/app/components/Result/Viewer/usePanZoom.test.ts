// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { usePanZoom } from './usePanZoom';

describe('usePanZoom before its stage is on the page', () => {
  it('keeps a usable view: the stage counts as one pixel, so the picture fits at a scale above zero', () => {
    const { result } = renderHook(() =>
      usePanZoom({ width: 800, height: 600 }),
    );
    expect(result.current.stageRef.current).toBeNull();
    expect(result.current.view.scale).toBeGreaterThan(0);
    expect(result.current.view.scale).toBeLessThan(1);
  });

  it('can still be zoomed and fitted again without a stage to listen on', () => {
    const { result } = renderHook(() =>
      usePanZoom({ width: 800, height: 600 }),
    );
    const fitted = result.current.view.scale;
    act(() => result.current.zoomIn());
    expect(result.current.view.scale).toBeGreaterThan(fitted);
    act(() => result.current.fit());
    expect(result.current.view.scale).toBe(fitted);
  });
});
