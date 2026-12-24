// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { discardSharedPhotos, takeSharedPhotos } from './sharedPhotos';
import { useSharedPhotos } from './useSharedPhotos';

vi.mock('./sharedPhotos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sharedPhotos')>()),
  discardSharedPhotos: vi.fn(),
  takeSharedPhotos: vi.fn(),
}));

const take = vi.mocked(takeSharedPhotos);
const discard = vi.mocked(discardSharedPhotos);

function photo(name: string) {
  return new File(['x'], name, { type: 'image/jpeg' });
}

describe('useSharedPhotos', () => {
  beforeEach(() => {
    take.mockReset();
    discard.mockReset().mockResolvedValue();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('deletes a share no page ever took on a plain visit, and hands nothing over', () => {
    const receive = vi.fn();

    renderHook(() => useSharedPhotos(receive));

    expect(discard).toHaveBeenCalledOnce();
    expect(take).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
  });

  it('reports a leftover share that cannot be deleted', async () => {
    const failure = new Error('cache locked');
    discard.mockRejectedValue(failure);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    renderHook(() => useSharedPhotos(vi.fn()));

    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        'Deleting an untaken share failed:',
        failure,
      ),
    );
    consoleError.mockRestore();
  });

  // Strict mode runs the effect twice, the second time without the marker the first dropped.
  it('leaves the share alone that its first run is still taking', async () => {
    window.history.replaceState(null, '', '/?shared=1');
    const shared = [photo('a.jpg')];
    take.mockResolvedValue(shared);
    const receive = vi.fn();

    renderHook(() => useSharedPhotos(receive), { wrapper: StrictMode });

    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(shared));
    expect(take).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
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
