// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { RgbaImage } from '../../vision/types';
import { deferred, rgbaImage } from './canvas.test-support';
import { FAKE_OPENING, fakeResult } from './result.test-support';
import { useComposite } from './useComposite';

const tick = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));

const PARAMS_A = {
  background: 'median' as const,
  ghostStrength: 0.1,
  ghostBlur: 1,
  glow: 0.1,
  trails: false,
  trail: 1,
};
const PARAMS_B = {
  background: 'median' as const,
  ghostStrength: 0.9,
  ghostBlur: 9,
  glow: 0.9,
  trails: false,
  trail: 1,
};

describe('useComposite', () => {
  it('opens on the picture the run rendered, without asking for it again', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3, 7));
    const result = fakeResult({ render });
    const { result: hook } = renderHook(() => useComposite(result));
    expect(hook.current.params).toBe(FAKE_OPENING.params);
    expect(hook.current.image).toBe(FAKE_OPENING.image);
    expect(hook.current.error).toBe('');
    await tick();
    expect(render).not.toHaveBeenCalled();
  });

  it('debounces renders so a burst of changes renders once, and shows it', async () => {
    const image = rgbaImage(4, 3, 7);
    const render = vi.fn(async () => image);
    const result = fakeResult({ render });
    const { result: hook } = renderHook(() =>
      useComposite(result, { debounceMs: 20 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    act(() => hook.current.setParams(PARAMS_B));
    expect(render).not.toHaveBeenCalled();
    await waitFor(() => expect(hook.current.image).toBe(image));
    expect(render).toHaveBeenCalledExactlyOnceWith(PARAMS_B);
  });

  it('draws only the newest render when an older one resolves later', async () => {
    const first = deferred<RgbaImage>();
    const second = deferred<RgbaImage>();
    const answers = [first.promise, second.promise];
    const render = vi.fn(
      () => answers.shift() ?? Promise.resolve(rgbaImage(1, 1)),
    );
    const result = fakeResult({ render });
    const { result: hook } = renderHook(() =>
      useComposite(result, { debounceMs: 0 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    await tick();
    act(() => hook.current.setParams(PARAMS_B));
    await tick();
    expect(render).toHaveBeenCalledTimes(2);

    const newest = rgbaImage(4, 3, 2);
    await act(async () => {
      second.resolve(newest);
      await Promise.resolve();
    });
    expect(hook.current.image).toBe(newest);

    await act(async () => {
      first.resolve(rgbaImage(4, 3, 1));
      await Promise.resolve();
    });
    expect(hook.current.image).toBe(newest);
  });

  it('surfaces the message of a render that failed and keeps the last picture', async () => {
    const result = fakeResult({
      render: vi.fn(() => Promise.reject(new Error('worker gone'))),
    });
    const { result: hook } = renderHook(() =>
      useComposite(result, { debounceMs: 0 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    await waitFor(() => expect(hook.current.error).toBe('worker gone'));
    expect(hook.current.image).toBe(FAKE_OPENING.image);
  });

  it('describes a non-Error rejection as text', async () => {
    const render = vi.fn<() => Promise<RgbaImage>>().mockRejectedValue('boom');
    const result = fakeResult({ render });
    const { result: hook } = renderHook(() =>
      useComposite(result, { debounceMs: 0 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    await waitFor(() => expect(hook.current.error).toBe('boom'));
  });

  it('ignores the failure of a render a newer one has replaced', async () => {
    const first = deferred<RgbaImage>();
    const later = rgbaImage(4, 3, 3);
    const answers = [first.promise, Promise.resolve(later)];
    const render = vi.fn(
      () => answers.shift() ?? Promise.resolve(rgbaImage(1, 1)),
    );
    const result = fakeResult({ render });
    const { result: hook } = renderHook(() =>
      useComposite(result, { debounceMs: 0 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    await tick();
    act(() => hook.current.setParams(PARAMS_B));
    await tick();
    await act(async () => {
      first.reject(new Error('too late'));
      await Promise.resolve();
    });
    expect(hook.current.error).toBe('');
    expect(hook.current.image).toBe(later);
  });

  it('ignores a render that settles after unmount', async () => {
    const pending = deferred<RgbaImage>();
    const render = vi.fn(() => pending.promise);
    const result = fakeResult({ render });
    const { result: hook, unmount } = renderHook(() =>
      useComposite(result, { debounceMs: 0 }),
    );
    act(() => hook.current.setParams(PARAMS_A));
    await waitFor(() => expect(render).toHaveBeenCalledOnce());
    unmount();
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    pending.resolve(rgbaImage(1, 1));
    await tick();
    expect(hook.current.image).toBe(FAKE_OPENING.image);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
