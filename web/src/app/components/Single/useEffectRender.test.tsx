// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { SingleResult } from '../../exposure/runSingle';
import { DEFAULT_EFFECT_PARAMS } from '../../vision/effects/effectParams';
import type { RgbaImage } from '../../vision/types';
import { deferred, rgbaImage } from '../Result/canvas.test-support';
import { useEffectRender } from './useEffectRender';

const OPENING = rgbaImage(4, 3, 50);

function fakeSingle(render: SingleResult['render']): SingleResult {
  return {
    width: 4,
    height: 3,
    opening: { params: DEFAULT_EFFECT_PARAMS, image: OPENING },
    render,
    renderReference: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('useEffectRender', () => {
  it('opens on the picture the run rendered, without asking for it again', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3, 1));
    const { result } = renderHook(() => useEffectRender(fakeSingle(render)));
    expect(result.current.params).toBe(DEFAULT_EFFECT_PARAMS);
    expect(result.current.image).toBe(OPENING);
    expect(result.current.error).toBe('');
    await act(async () => {});
    expect(render).not.toHaveBeenCalled();
  });

  it('renders a change after the debounce, and only the newest of several quick ones', async () => {
    vi.useFakeTimers();
    try {
      const image = rgbaImage(4, 3, 1);
      const render = vi.fn(async () => image);
      const single = fakeSingle(render);
      const { result } = renderHook(() => useEffectRender(single));
      act(() =>
        result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.6 }),
      );
      act(() =>
        result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.8 }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(79);
      });
      expect(render).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(render).toHaveBeenCalledExactlyOnceWith({
        ...DEFAULT_EFFECT_PARAMS,
        strength: 0.8,
      });
      expect(result.current.image).toBe(image);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a slow render that resolves after a newer one', async () => {
    const slow = deferred<RgbaImage>();
    const fast = rgbaImage(4, 3, 9);
    const render = vi
      .fn<SingleResult['render']>()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue(fast);
    const { result } = renderHook(() => useEffectRender(fakeSingle(render)));
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, effect: 'smoke' }),
    );
    await waitFor(() => expect(render).toHaveBeenCalledOnce());
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, effect: 'liquid' }),
    );
    await waitFor(() => expect(result.current.image).toBe(fast));
    await act(async () => slow.resolve(rgbaImage(4, 3, 1)));
    expect(result.current.image).toBe(fast);
  });

  it('reports a render that failed and keeps the last picture', async () => {
    const render = vi.fn(async () => {
      throw new Error('out of memory');
    });
    const { result } = renderHook(() => useEffectRender(fakeSingle(render)));
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.2 }),
    );
    await waitFor(() => expect(result.current.error).toBe('out of memory'));
    expect(result.current.image).toBe(OPENING);
  });

  it('ignores the failure of a render a newer one has replaced', async () => {
    const slow = deferred<RgbaImage>();
    const render = vi
      .fn<SingleResult['render']>()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue(rgbaImage(4, 3, 3));
    const { result } = renderHook(() => useEffectRender(fakeSingle(render)));
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.2 }),
    );
    await waitFor(() => expect(render).toHaveBeenCalledOnce());
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.3 }),
    );
    await waitFor(() => expect(render).toHaveBeenCalledTimes(2));
    await act(async () => slow.reject(new Error('too late')));
    expect(result.current.error).toBe('');
  });

  it('sets no state once unmounted', async () => {
    const pending = deferred<RgbaImage>();
    const render = vi.fn(() => pending.promise);
    const { result, unmount } = renderHook(() =>
      useEffectRender(fakeSingle(render)),
    );
    act(() =>
      result.current.setParams({ ...DEFAULT_EFFECT_PARAMS, strength: 0.2 }),
    );
    await waitFor(() => expect(render).toHaveBeenCalledOnce());
    unmount();
    await act(async () => pending.resolve(rgbaImage(4, 3, 1)));
    expect(result.current.image).toBe(OPENING);
  });
});
