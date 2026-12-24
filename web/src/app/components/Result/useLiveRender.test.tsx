// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RgbaImage } from '../../vision/types';
import { deferred, rgbaImage } from './canvas.test-support';
import { SETTLE_MS, useLiveRender, type LiveRenderer } from './useLiveRender';

const OPENING = { params: 0, image: rgbaImage(4, 3, 50) };

type Render = (params: number) => Promise<RgbaImage>;

function renderer(render: Render, preview?: Render): LiveRenderer<number> {
  return preview
    ? { opening: OPENING, render, preview }
    : { opening: OPENING, render };
}

/** A render whose answers are settled by the test, in any order; `calls` lists the params asked for. */
function controlled() {
  const pending: ReturnType<typeof deferred<RgbaImage>>[] = [];
  const render = vi.fn((params: number) => {
    void params;
    const answer = deferred<RgbaImage>();
    pending.push(answer);
    return answer.promise;
  });
  const settle = async (index: number, image: RgbaImage) => {
    await act(async () => {
      pending[index].resolve(image);
      await Promise.resolve();
    });
  };
  const fail = async (index: number, error: unknown) => {
    await act(async () => {
      pending[index].reject(error);
      await Promise.resolve();
    });
  };
  const calls = () => render.mock.calls.map(([params]) => params);
  return { render, settle, fail, calls };
}

afterEach(() => vi.useRealTimers());

describe('useLiveRender without a preview', () => {
  it('opens on the picture the run rendered, final, without asking for it again', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3, 1));
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    expect(result.current.params).toBe(0);
    expect(result.current.image).toBe(OPENING.image);
    expect(result.current.final).toBe(true);
    expect(result.current.error).toBe('');
    await act(async () => {});
    expect(render).not.toHaveBeenCalled();
  });

  it('renders a change at once, at full size, and is not final until it lands', async () => {
    const { render, settle, calls } = controlled();
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    expect(calls()).toEqual([1]);
    expect(result.current.params).toBe(1);
    expect(result.current.final).toBe(false);
    const image = rgbaImage(4, 3, 1);
    await settle(0, image);
    expect(result.current.image).toBe(image);
    expect(result.current.final).toBe(true);
  });

  it('renders one at a time: of the changes made meanwhile only the newest, once the one in flight lands', async () => {
    const { render, settle, calls } = controlled();
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    act(() => result.current.setParams(2));
    act(() => result.current.setParams(3));
    expect(calls()).toEqual([1]);
    const stale = rgbaImage(4, 3, 1);
    await settle(0, stale);
    // The picture of an older change is still newer than what was shown: it is drawn, but not final.
    expect(result.current.image).toBe(stale);
    expect(result.current.final).toBe(false);
    expect(calls()).toEqual([1, 3]);
    const newest = rgbaImage(4, 3, 3);
    await settle(1, newest);
    expect(result.current.image).toBe(newest);
    expect(result.current.final).toBe(true);
  });

  it('surfaces the message of a failed render of the latest params and keeps the last picture', async () => {
    const render = vi.fn(() => Promise.reject(new Error('worker gone')));
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    await waitFor(() => expect(result.current.error).toBe('worker gone'));
    expect(result.current.image).toBe(OPENING.image);
    expect(result.current.final).toBe(false);
  });

  it('describes a non-Error rejection as text', async () => {
    const render = vi.fn<Render>().mockRejectedValue('boom');
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    await waitFor(() => expect(result.current.error).toBe('boom'));
  });

  it('ignores the failure of a render a newer change has replaced, and still starts the newer one', async () => {
    const { render, settle, fail, calls } = controlled();
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    act(() => result.current.setParams(2));
    await fail(0, new Error('too late'));
    expect(result.current.error).toBe('');
    expect(calls()).toEqual([1, 2]);
    const later = rgbaImage(4, 3, 2);
    await settle(1, later);
    expect(result.current.image).toBe(later);
  });

  it('clears the message of a failed render as soon as the params change', async () => {
    const { render, settle, fail } = controlled();
    const { result } = renderHook(() => useLiveRender(renderer(render)));
    act(() => result.current.setParams(1));
    await fail(0, new Error('boom'));
    expect(result.current.error).toBe('boom');
    act(() => result.current.setParams(2));
    expect(result.current.error).toBe('');
    await settle(1, rgbaImage(4, 3, 2));
    expect(result.current.error).toBe('');
    expect(result.current.final).toBe(true);
  });

  it('ignores a render that settles after unmount, and starts nothing more', async () => {
    const { render, settle, calls } = controlled();
    const { result, unmount } = renderHook(() =>
      useLiveRender(renderer(render)),
    );
    act(() => result.current.setParams(1));
    act(() => result.current.setParams(2));
    unmount();
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    await settle(0, rgbaImage(1, 1));
    expect(result.current.image).toBe(OPENING.image);
    expect(calls()).toEqual([1]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('ignores a failure after unmount', async () => {
    const { render, fail } = controlled();
    const { result, unmount } = renderHook(() =>
      useLiveRender(renderer(render)),
    );
    act(() => result.current.setParams(1));
    unmount();
    await fail(0, new Error('gone'));
    expect(result.current.error).toBe('');
  });
});

describe('useLiveRender with a preview', () => {
  it('previews every change at once and asks for the full size once the params rest', async () => {
    vi.useFakeTimers();
    const full = controlled();
    const preview = controlled();
    const { result } = renderHook(() =>
      useLiveRender(renderer(full.render, preview.render)),
    );
    act(() => result.current.setParams(1));
    expect(preview.calls()).toEqual([1]);
    const small = rgbaImage(2, 1, 1);
    await preview.settle(0, small);
    expect(result.current.image).toBe(small);
    expect(result.current.final).toBe(false);
    act(() => result.current.setParams(2));
    expect(preview.calls()).toEqual([1, 2]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    });
    expect(full.calls()).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(full.calls()).toEqual([2]);
    const large = rgbaImage(4, 3, 2);
    await full.settle(0, large);
    expect(result.current.image).toBe(large);
    expect(result.current.final).toBe(true);
    // The preview of the change already shown at full size is dropped.
    await preview.settle(1, rgbaImage(2, 1, 2));
    expect(result.current.image).toBe(large);
    expect(result.current.final).toBe(true);
  });

  it('keeps previewing while a full-size render is in flight, and drops that render once a newer change was drawn', async () => {
    vi.useFakeTimers();
    const full = controlled();
    const preview = controlled();
    const { result } = renderHook(() =>
      useLiveRender(renderer(full.render, preview.render)),
    );
    act(() => result.current.setParams(1));
    await preview.settle(0, rgbaImage(2, 1, 1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    expect(full.calls()).toEqual([1]);
    act(() => result.current.setParams(2));
    expect(preview.calls()).toEqual([1, 2]);
    const newer = rgbaImage(2, 1, 2);
    await preview.settle(1, newer);
    expect(result.current.image).toBe(newer);
    await full.settle(0, rgbaImage(4, 3, 1));
    expect(result.current.image).toBe(newer);
    expect(result.current.final).toBe(false);
  });

  it('asks for no full size while the params keep changing, nor after unmount', async () => {
    vi.useFakeTimers();
    const full = controlled();
    const preview = controlled();
    const { result, unmount } = renderHook(() =>
      useLiveRender(renderer(full.render, preview.render)),
    );
    act(() => result.current.setParams(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 10);
    });
    act(() => result.current.setParams(2));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS - 10);
    });
    expect(full.calls()).toEqual([]);
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    expect(full.calls()).toEqual([]);
  });
  it('clears the message of a failed preview when the full size of the same change lands', async () => {
    vi.useFakeTimers();
    const full = controlled();
    const preview = controlled();
    const { result } = renderHook(() =>
      useLiveRender(renderer(full.render, preview.render)),
    );
    act(() => result.current.setParams(1));
    await preview.fail(0, new Error('no preview'));
    expect(result.current.error).toBe('no preview');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    await full.settle(0, rgbaImage(4, 3, 1));
    expect(result.current.error).toBe('');
    expect(result.current.final).toBe(true);
  });

  it('keeps the message of a failed full size when its late preview lands', async () => {
    vi.useFakeTimers();
    const full = controlled();
    const preview = controlled();
    const { result } = renderHook(() =>
      useLiveRender(renderer(full.render, preview.render)),
    );
    act(() => result.current.setParams(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    });
    await full.fail(0, new Error('no picture'));
    const late = rgbaImage(2, 1, 1);
    await preview.settle(0, late);
    expect(result.current.image).toBe(late);
    expect(result.current.error).toBe('no picture');
    expect(result.current.final).toBe(false);
  });
});
