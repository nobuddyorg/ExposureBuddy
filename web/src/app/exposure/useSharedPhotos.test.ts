// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { takeSharedPhotos } from './sharedPhotos';
import { useSharedPhotos } from './useSharedPhotos';

vi.mock('./sharedPhotos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sharedPhotos')>()),
  takeSharedPhotos: vi.fn(),
}));

const take = vi.mocked(takeSharedPhotos);

function photo(name: string) {
  return new File(['x'], name, { type: 'image/jpeg' });
}

describe('useSharedPhotos', () => {
  beforeEach(() => {
    take.mockReset();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('does nothing on a plain visit', () => {
    const receive = vi.fn();

    renderHook(() => useSharedPhotos(receive));

    expect(take).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
  });

  it('hands the shared photos over once and drops the marker from the address', async () => {
    window.history.replaceState(null, '', '/?shared=1#top');
    const shared = [photo('a.jpg'), photo('b.jpg')];
    take.mockResolvedValue(shared);
    const receive = vi.fn();

    const { rerender } = renderHook(() => useSharedPhotos(receive));
    rerender();

    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(shared));
    expect(take).toHaveBeenCalledOnce();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#top');
  });

  // The page says nothing arrived rather than staying silent about a share that went missing.
  it('hands over an empty list, and reports why, when the shared photos cannot be read', async () => {
    window.history.replaceState(null, '', '/?shared=1');
    const failure = new Error('cache gone');
    take.mockRejectedValue(failure);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const receive = vi.fn();

    renderHook(() => useSharedPhotos(receive));

    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith([]));
    expect(consoleError).toHaveBeenCalledWith(
      'Reading the shared photos failed:',
      failure,
    );
    consoleError.mockRestore();
  });
});
