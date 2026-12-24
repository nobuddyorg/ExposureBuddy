// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readShotDate } from '../../exposure/exifDate';
import {
  deferred,
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from './canvas.test-support';
import { useExport, type ExportOptions } from './useExport';

let stubs: CanvasStubs;

beforeEach(() => {
  stubs = installCanvasStubs();
});

afterEach(() => {
  stubs.restore();
});

const NOW = () => new Date(2026, 8, 28, 14, 32);
const EXPECTED_NAME = 'exposurebuddy-2026-09-28-1432.jpg';
const PICTURE = rgbaImage(4, 3);

function setup(options: Partial<ExportOptions> = {}) {
  const canvas = document.createElement('canvas');
  const save = vi.fn();
  const hook = renderHook(
    ({ picture }) =>
      useExport({ current: canvas }, { save, now: NOW, ...options, picture }),
    { initialProps: { picture: PICTURE } },
  );
  return { ...hook, save };
}

const sharer = (share: (data: ShareData) => Promise<void>) => ({
  canShare: () => true,
  share,
});

describe('useExport: download', () => {
  it('encodes the canvas, saves it under the dated name and reports it', async () => {
    const { result, save } = setup();
    await act(() => result.current.download());
    expect(save).toHaveBeenCalledOnce();
    const [file, name] = save.mock.calls[0] as [File, string];
    expect(name).toBe(EXPECTED_NAME);
    expect(file.name).toBe(EXPECTED_NAME);
    expect(file.type).toBe('image/jpeg');
    expect(result.current.status).toEqual({
      kind: 'saved',
      name: EXPECTED_NAME,
    });
    expect(result.current.exported).toBe(true);
  });

  it('counts as exported only once something was saved', () => {
    const { result } = setup();
    expect(result.current.exported).toBe(false);
  });

  it('reports nothing when the save dialog is cancelled', async () => {
    const save = vi.fn(() =>
      Promise.reject(new DOMException('cancelled', 'AbortError')),
    );
    const { result } = setup({ save });
    await act(() => result.current.download());
    expect(result.current.status).toEqual({ kind: 'idle' });
    expect(result.current.exported).toBe(false);
  });

  it('reports a canvas that cannot be encoded', async () => {
    stubs.toBlob.mockImplementation((callback: BlobCallback) => callback(null));
    const { result, save } = setup();
    await act(() => result.current.download());
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({
      kind: 'failed',
      message: 'The canvas could not be encoded as JPEG.',
    });
  });

  it('reports a missing canvas instead of throwing', async () => {
    const save = vi.fn();
    const { result } = renderHook(() =>
      useExport({ current: null }, { picture: PICTURE, save, now: NOW }),
    );
    await act(() => result.current.download());
    expect(result.current.status).toMatchObject({ kind: 'failed' });
  });
});

describe('useExport: shooting date', () => {
  const WHEN = { kind: 'dated', timestamp: '2026:09:28 14:32:05' } as const;
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

  it('stamps the saved JPEG with the date the reference photo was taken', async () => {
    stubs.toBlob.mockImplementation((callback: BlobCallback) =>
      callback(new Blob([jpeg], { type: 'image/jpeg' })),
    );
    const { result, save } = setup({ shotDate: WHEN });
    await act(() => result.current.download());
    const [file] = save.mock.calls[0] as [File, string];
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(readShotDate(bytes)).toEqual(WHEN);
    expect(file.type).toBe('image/jpeg');
  });

  it('saves the JPEG exactly as encoded when the photo was undated', async () => {
    stubs.toBlob.mockImplementation((callback: BlobCallback) =>
      callback(new Blob([jpeg], { type: 'image/jpeg' })),
    );
    const { result, save } = setup();
    await act(() => result.current.download());
    const [file] = save.mock.calls[0] as [File, string];
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(
      Array.from(jpeg),
    );
  });
});

describe('useExport: share support', () => {
  it('answers unsupported in the prerender, before any navigator is asked', () => {
    const canShare = vi.fn(() => true);
    function Probe() {
      const { shareSupported } = useExport(
        { current: null },
        { picture: PICTURE, sharer: { canShare, share: vi.fn() } },
      );
      return <span>{String(shareSupported)}</span>;
    }
    expect(renderToString(<Probe />)).toContain('false');
    expect(canShare).not.toHaveBeenCalled();
  });

  it('is off without a file-capable Web Share API', () => {
    const { result } = setup();
    expect(result.current.shareSupported).toBe(false);
  });

  it('is on when the sharer accepts a JPEG file', async () => {
    const canShare = vi.fn(() => true);
    const { result } = setup({ sharer: { canShare, share: vi.fn() } });
    await waitFor(() => expect(result.current.shareSupported).toBe(true));
    const [probe] = canShare.mock.calls[0] as unknown as [ShareData];
    expect(probe.files?.[0].type).toBe('image/jpeg');
  });
});

describe('useExport: share', () => {
  it('hands the file and the title to the sharer', async () => {
    const share = vi.fn(async () => {});
    const { result, save } = setup({ sharer: sharer(share) });
    await act(() => result.current.share('My exposure'));
    const [data] = share.mock.calls[0] as unknown as [ShareData];
    expect(data.title).toBe('My exposure');
    expect(data.files?.[0].name).toBe(EXPECTED_NAME);
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ kind: 'idle' });
    expect(result.current.exported).toBe(true);
  });

  it('falls back to a save when sharing fails for any other reason', async () => {
    const share = vi.fn(() => Promise.reject(new Error('no target')));
    const { result, save } = setup({ sharer: sharer(share) });
    await act(() => result.current.share('x'));
    expect(save).toHaveBeenCalledWith(expect.any(File), EXPECTED_NAME);
    expect(result.current.status).toEqual({
      kind: 'share_failed',
      name: EXPECTED_NAME,
    });
    expect(result.current.exported).toBe(true);
  });

  it('stays silent when the visitor dismissed the share sheet', async () => {
    const share = vi.fn(() =>
      Promise.reject(new DOMException('dismissed', 'AbortError')),
    );
    const { result, save } = setup({ sharer: sharer(share) });
    await act(() => result.current.share('x'));
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ kind: 'idle' });
    expect(result.current.exported).toBe(false);
  });

  it('reports an encoding failure before any sharing', async () => {
    stubs.toBlob.mockImplementation((callback: BlobCallback) => callback(null));
    const share = vi.fn(async () => {});
    const { result } = setup({ sharer: sharer(share) });
    await act(() => result.current.share('x'));
    expect(share).not.toHaveBeenCalled();
    expect(result.current.status).toMatchObject({ kind: 'failed' });
  });

  it('does nothing without a share function, as the button is hidden then', async () => {
    const { result, save } = setup({ sharer: { canShare: () => true } });
    await act(() => result.current.share('x'));
    expect(save).not.toHaveBeenCalled();
    expect(stubs.toBlob).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ kind: 'idle' });
    expect(result.current.exported).toBe(false);
  });

  it('reports the fallback save that failed too, and counts nothing as exported', async () => {
    const save = vi.fn(() => Promise.reject(new Error('disk full')));
    const share = vi.fn(() => Promise.reject(new Error('no target')));
    const { result } = setup({ save, sharer: sharer(share) });
    await act(() => result.current.share('x'));
    expect(result.current.status).toEqual({
      kind: 'failed',
      message: 'disk full',
    });
    expect(result.current.exported).toBe(false);
  });
});

describe('useExport: a double tap', () => {
  it('saves once, and saves again once the first is done', async () => {
    const pending = deferred<void>();
    const save = vi.fn(() => pending.promise);
    const { result } = setup({ save });
    await act(async () => {
      const first = result.current.download();
      await result.current.download();
      pending.resolve();
      await first;
    });
    expect(save).toHaveBeenCalledOnce();
    await act(() => result.current.download());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('shares once, and a share sheet that never answers does not block saving', async () => {
    const share = vi.fn(() => new Promise<void>(() => {}));
    const { result, save } = setup({ sharer: sharer(share) });
    await act(async () => {
      void result.current.share('x');
      await result.current.share('x');
      await result.current.download();
    });
    expect(share).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
  });
});

describe('useExport: another picture', () => {
  it('counts as unsaved and carries no notice of the one before', async () => {
    const { result, rerender } = setup();
    await act(() => result.current.download());
    rerender({ picture: PICTURE });
    expect(result.current.exported).toBe(true);
    rerender({ picture: rgbaImage(4, 3) });
    expect(result.current.exported).toBe(false);
    expect(result.current.status).toEqual({ kind: 'idle' });
  });

  it('is not marked saved by an export that began before it was drawn', async () => {
    const pending = deferred<void>();
    const save = vi.fn(() => pending.promise);
    const { result, rerender } = setup({ save });
    const download = result.current.download();
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    rerender({ picture: rgbaImage(4, 3) });
    await act(async () => {
      pending.resolve();
      await download;
    });
    expect(result.current.exported).toBe(false);
    expect(result.current.status).toEqual({ kind: 'idle' });
  });
});
