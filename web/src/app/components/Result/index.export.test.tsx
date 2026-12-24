// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RgbaImage } from '../../vision/types';
import {
  deferred,
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from './canvas.test-support';
import { fakeResult, renderResult } from './result.test-support';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  stubs = installCanvasStubs();
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: () => 'blob:result',
    revokeObjectURL: () => {},
  });
});

afterEach(() => {
  stubs.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Web Share support as jsdom lacks it: both methods defined on the navigator for one test. */
function stubWebShare(share: (data: ShareData) => Promise<void>) {
  Object.defineProperty(navigator, 'canShare', {
    value: () => true,
    configurable: true,
  });
  Object.defineProperty(navigator, 'share', {
    value: share,
    configurable: true,
  });
  return () => {
    delete (navigator as { canShare?: unknown }).canShare;
    delete (navigator as { share?: unknown }).share;
  };
}

describe('Result: save', () => {
  it('waits for the picture of a change before it saves, shares or opens full screen', async () => {
    const pending = deferred<RgbaImage>();
    renderResult(fakeResult({ render: vi.fn(() => pending.promise) }));
    fireEvent.change(screen.getByTestId('ghost-slider'), {
      target: { value: '40' },
    });
    expect(screen.getByTestId('download')).toBeDisabled();
    expect(screen.getByTestId('open-viewer')).toBeDisabled();
    expect(screen.getByTestId('result-canvas')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByTestId('export-status')).toHaveTextContent(
      'Drawing the picture at full size',
    );
    pending.resolve(rgbaImage(4, 3, 9));
    await waitFor(() => expect(screen.getByTestId('download')).toBeEnabled());
    expect(screen.getByTestId('open-viewer')).toBeEnabled();
    expect(screen.getByTestId('export-status')).toHaveTextContent('');
  });

  it('clicks a download anchor with a dated JPEG name and confirms it', async () => {
    const user = userEvent.setup();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });
    renderResult();
    await user.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(clicked[0].download).toMatch(
      /^exposurebuddy-\d{4}-\d{2}-\d{2}-\d{4}\.jpg$/,
    );
    expect(stubs.toBlob).toHaveBeenCalledWith(
      expect.any(Function),
      'image/jpeg',
      0.92,
    );
    expect(screen.getByTestId('export-status')).toHaveAttribute(
      'role',
      'status',
    );
    expect(screen.getByTestId('export-status')).toHaveTextContent(
      `Saved as ${clicked[0].download}`,
    );
  });
});

/** Whether leaving now would ask, as a synthetic beforeunload reaches the app's listener. */
function leavingAsks(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('Result: save', () => {
  it('asks again before leaving once a saved picture has changed, and takes the notice back', async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderResult();
    expect(leavingAsks()).toBe(true);
    await user.click(screen.getByTestId('download'));
    await waitFor(() => expect(leavingAsks()).toBe(false));
    fireEvent.change(screen.getByTestId('ghost-slider'), {
      target: { value: '40' },
    });
    await waitFor(() => expect(leavingAsks()).toBe(true));
    expect(screen.getByTestId('download')).toBeEnabled();
    expect(screen.getByTestId('export-status')).toBeEmptyDOMElement();
  });

  it('reports a canvas the browser could not encode', async () => {
    const user = userEvent.setup();
    stubs.toBlob.mockImplementation((callback: BlobCallback) => callback(null));
    renderResult();
    await user.click(screen.getByTestId('download'));
    await waitFor(() =>
      expect(screen.getByTestId('export-status')).toHaveTextContent(
        'Something went wrong: The canvas could not be encoded as JPEG.',
      ),
    );
  });
});

describe('Result: share', () => {
  it('hides the share button where the browser cannot share files', () => {
    renderResult();
    expect(screen.queryByTestId('share')).toBeNull();
    expect(screen.getByTestId('download').className).toContain('bg-accent');
  });

  it('shares the JPEG with the screen title when the browser can', async () => {
    const user = userEvent.setup();
    const share = vi.fn(async () => {});
    const restore = stubWebShare(share);
    try {
      renderResult();
      await user.click(await screen.findByRole('button', { name: 'Share' }));
      await waitFor(() => expect(share).toHaveBeenCalledOnce());
      const [data] = share.mock.calls[0] as unknown as [ShareData];
      expect(data.title).toBe('Your long exposure');
      expect(data.files?.[0].type).toBe('image/jpeg');
      expect(screen.getByTestId('export-status')).toHaveTextContent('');
    } finally {
      restore();
    }
  });

  it('saves instead and says so when sharing fails', async () => {
    const user = userEvent.setup();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const restore = stubWebShare(() => Promise.reject(new Error('no app')));
    try {
      renderResult();
      await user.click(await screen.findByTestId('share'));
      await waitFor(() =>
        expect(screen.getByTestId('export-status')).toHaveTextContent(
          'Sharing did not work, so the image was saved instead.',
        ),
      );
      expect(click).toHaveBeenCalledOnce();
    } finally {
      restore();
    }
  });

  it('says nothing when the visitor dismissed the share sheet', async () => {
    const user = userEvent.setup();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const share = vi.fn(() =>
      Promise.reject(new DOMException('dismissed', 'AbortError')),
    );
    const restore = stubWebShare(share);
    try {
      renderResult();
      await user.click(await screen.findByTestId('share'));
      await waitFor(() => expect(share).toHaveBeenCalledOnce());
      expect(click).not.toHaveBeenCalled();
      expect(screen.getByTestId('export-status')).toHaveTextContent('');
    } finally {
      restore();
    }
  });
});
