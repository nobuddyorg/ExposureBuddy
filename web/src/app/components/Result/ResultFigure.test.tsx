// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from './canvas.test-support';
import { FAKE_OPENING, fakeResult, renderResult } from './result.test-support';
import { HOLD_DELAY_MS } from './useCompare';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  stubs = installCanvasStubs();
});

afterEach(() => {
  vi.useRealTimers();
  stubs.restore();
});

const drawnImages = () =>
  stubs.context.putImageData.mock.calls.map(([drawn]) => drawn as ImageData);

const canvas = () => screen.getByTestId('result-canvas');

describe('ResultFigure: full screen', () => {
  it('opens on a tap of the picture and draws the picture already on screen, without rendering again', () => {
    const render = vi.fn(async () => rgbaImage(4, 3, 1));
    renderResult(fakeResult({ render }));
    expect(screen.queryByTestId('viewer')).toBeNull();
    fireEvent.pointerDown(canvas());
    fireEvent.pointerUp(canvas());
    expect(screen.getByTestId('viewer')).toBeVisible();
    expect(drawnImages().map((drawn) => drawn.data)).toEqual([
      FAKE_OPENING.image.data,
      FAKE_OPENING.image.data,
    ]);
    expect(render).not.toHaveBeenCalled();
    expect(screen.getByTestId('viewer-canvas')).toHaveAccessibleName(
      'Combined long-exposure image',
    );
  });

  it('does not open when the press was a hold to compare, or a scroll took the touch', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    renderResult();
    fireEvent.pointerDown(canvas());
    vi.advanceTimersByTime(HOLD_DELAY_MS);
    fireEvent.pointerUp(canvas());
    fireEvent.pointerDown(canvas());
    fireEvent.pointerCancel(canvas());
    fireEvent.pointerUp(canvas());
    fireEvent.pointerDown(canvas());
    fireEvent.pointerLeave(canvas());
    fireEvent.pointerUp(canvas());
    fireEvent.pointerUp(canvas());
    expect(screen.queryByTestId('viewer')).toBeNull();
  });

  it('takes a right click for neither a tap nor a hold', async () => {
    const renderReference = vi.fn(async () => rgbaImage(4, 3, 200));
    renderResult(fakeResult({ renderReference }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.pointerDown(canvas(), { button: 2 });
    vi.advanceTimersByTime(HOLD_DELAY_MS);
    fireEvent.pointerUp(canvas(), { button: 2 });
    expect(screen.queryByTestId('viewer')).toBeNull();
    expect(renderReference).not.toHaveBeenCalled();
  });

  it('opens from its button and closes on Escape, handing the focus back', async () => {
    const user = userEvent.setup();
    renderResult();
    const open = screen.getByRole('button', { name: 'View full screen' });
    await user.click(open);
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
  });

  it('compares there too: the photo is shown full screen and the toggle is pressed on both', async () => {
    const user = userEvent.setup();
    const reference = rgbaImage(4, 3, 200);
    renderResult(fakeResult({ renderReference: async () => reference }));
    await user.click(screen.getByTestId('open-viewer'));
    await user.click(screen.getByTestId('viewer-compare'));
    await waitFor(() =>
      expect(screen.getByTestId('viewer-canvas')).toHaveAccessibleName(
        'One of the original photos',
      ),
    );
    expect(drawnImages().at(-1)?.data).toBe(reference.data);
    expect(screen.getByTestId('viewer-compare')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByTestId('viewer-close'));
    expect(screen.getByTestId('compare-toggle')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
