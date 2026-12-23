// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultCompositeParams } from '../../vision/stack/compositeParams';
import { GHOSTS_EVERYWHERE } from '../../vision/stack/ghostMask';
import type { RgbaImage } from '../../vision/types';
import {
  deferred,
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from './canvas.test-support';
import { fakeResult, frameReports, renderResult } from './result.test-support';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  stubs = installCanvasStubs();
});

afterEach(() => {
  stubs.restore();
});

// fakeResult: 5 aligned frames, 4 × 3 px.
const FAKE_RESULT_DEFAULTS = defaultCompositeParams({
  frameCount: 5,
  longEdge: 4,
});

const drawnImages = () =>
  stubs.context.putImageData.mock.calls.map(([drawn]) => drawn as ImageData);

describe('Result: mounting', () => {
  it('draws the picture the run rendered in the same commit, at the result size, without rendering again', () => {
    const composite = rgbaImage(4, 3, 100);
    const render = vi.fn(async () => rgbaImage(4, 3, 1));
    renderResult(
      fakeResult({
        render,
        opening: { params: FAKE_RESULT_DEFAULTS, image: composite },
      }),
    );
    expect(drawnImages()).toHaveLength(1);
    const [drawn] = drawnImages();
    expect([drawn.width, drawn.height]).toEqual([4, 3]);
    expect(drawn.data).toBe(composite.data);
    expect(render).not.toHaveBeenCalled();
    expect(screen.getByTestId('download')).toBeEnabled();
    const canvas = screen.getByTestId('result-canvas');
    expect(canvas).toHaveAttribute('width', '4');
    expect(canvas).toHaveAttribute('height', '3');
    expect(canvas).toHaveAttribute('role', 'img');
    expect(canvas).toHaveAccessibleName('Combined long-exposure image');
  });

  it('shows the stats line with aligned, total and the size', () => {
    renderResult();
    expect(screen.getByTestId('result-stats')).toHaveTextContent(
      '5 of 6 photos aligned · 4 × 3 px',
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your long exposure',
    );
  });

  it('names the photos that did not line up', () => {
    renderResult(
      fakeResult({
        frames: frameReports(['aligned', 'reference', 'skipped']),
      }),
    );
    expect(screen.getByTestId('result-skipped')).toHaveTextContent(
      '1 photo did not line up with the others and was left out.',
    );
  });

  it('tells blurred and unreadable photos apart from those that did not line up', () => {
    renderResult(
      fakeResult({
        alignedCount: 2,
        frames: frameReports([
          'blurred',
          'unreadable',
          'skipped',
          'reference',
          'blurred',
          'unreadable',
          'aligned',
          'unreadable',
        ]),
      }),
    );
    expect(screen.getByTestId('result-blurred')).toHaveTextContent(
      '2 photos were blurred, so they were left out rather than soften the result.',
    );
    expect(screen.getByTestId('result-skipped')).toHaveTextContent(
      '1 photo did not line up',
    );
    expect(screen.getByTestId('result-unreadable')).toHaveTextContent(
      '3 photos could not be read by this browser and were left out.',
    );
  });

  it('says nothing about photos left out when every one lined up', () => {
    renderResult(
      fakeResult({ frames: frameReports(['aligned', 'reference']) }),
    );
    for (const leftOut of ['skipped', 'blurred', 'unreadable'])
      expect(screen.queryByTestId(`result-${leftOut}`)).toBeNull();
  });

  it('says how much of the picture no photo showed behind the movers, to a tenth of a percent', () => {
    renderResult(fakeResult({ unseenShare: 0.01234 }));
    expect(screen.getByTestId('result-unseen')).toHaveTextContent(
      '1.2 % of the picture showed something moving in every photo',
    );
  });

  it('names a tiny share that no photo showed as a tenth of a percent, never as 0', () => {
    renderResult(fakeResult({ unseenShare: 0.0001 }));
    expect(screen.getByTestId('result-unseen')).toHaveTextContent(/^0.1 %/);
  });

  it('says nothing about unseen ground when every pixel was seen', () => {
    renderResult(fakeResult({ unseenShare: 0 }));
    expect(screen.queryByTestId('result-unseen')).toBeNull();
  });

  it('puts the compare hint under the image', () => {
    renderResult();
    expect(screen.getByRole('figure')).toContainElement(
      screen.getByText(
        'Tap the image for full screen; press and hold it to compare it with one photo',
      ),
    );
  });

  it('goes back to change the settings, or to pick new photos, each through its own callback', async () => {
    const user = userEvent.setup();
    const { onChangeSettings, onNewPhotos } = renderResult();
    await user.click(screen.getByRole('button', { name: 'Change settings' }));
    expect(onChangeSettings).toHaveBeenCalledOnce();
    expect(onNewPhotos).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'New photos' }));
    expect(onNewPhotos).toHaveBeenCalledOnce();
    expect(onChangeSettings).toHaveBeenCalledOnce();
  });

  it('surfaces a render that failed', async () => {
    renderResult(
      fakeResult({ render: vi.fn(() => Promise.reject(new Error('lost'))) }),
    );
    fireEvent.change(screen.getByTestId('ghost-slider'), {
      target: { value: '40' },
    });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Something went wrong: lost',
      ),
    );
    // Nothing is in flight any more, so the status must not claim the picture is being drawn.
    expect(screen.getByTestId('export-status')).toBeEmptyDOMElement();
    expect(screen.getByTestId('download')).toBeDisabled();
  });

  it('drops the message of a failed render once the next change is drawn', async () => {
    const render = vi
      .fn(async () => rgbaImage(4, 3))
      .mockRejectedValueOnce(new Error('lost'));
    renderResult(fakeResult({ render }));
    const slider = screen.getByTestId('ghost-slider');
    fireEvent.change(slider, { target: { value: '40' } });
    await screen.findByRole('alert');
    fireEvent.change(slider, { target: { value: '50' } });
    await waitFor(() => expect(screen.getByTestId('download')).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Result: sliders', () => {
  it('shows the defaults for the frame count with their units', () => {
    renderResult();
    // Five frames of 4 × 3 px: fainter ghosts than a settled burst and no blur worth a pixel.
    expect(screen.getByTestId('ghost-slider')).toHaveValue('30');
    expect(screen.getByTestId('blur-slider')).toHaveValue('0');
    expect(screen.getByTestId('glow-slider')).toHaveValue('25');
    expect(
      screen.getByRole('slider', { name: 'Ghosts' }),
    ).toHaveAccessibleDescription('How visible moving things stay');
    expect(screen.getByRole('slider', { name: 'Blur' })).toBeVisible();
    expect(screen.getByRole('slider', { name: 'Glow' })).toBeVisible();
  });

  it('re-renders with the mapped params after a move and shows the value', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3));
    renderResult(fakeResult({ render }));
    fireEvent.change(screen.getByTestId('ghost-slider'), {
      target: { value: '40' },
    });
    expect(screen.getByTestId('ghost-slider')).toHaveValue('40');
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('40 %');
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        background: 'median',
        ghostStrength: 0.4,
        ghostBlur: 0,
        glow: 0.25,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    );
    fireEvent.change(screen.getByTestId('blur-slider'), {
      target: { value: '16' },
    });
    fireEvent.change(screen.getByTestId('glow-slider'), {
      target: { value: '80' },
    });
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        background: 'median',
        ghostStrength: 0.4,
        ghostBlur: 16,
        glow: 0.8,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    );
    // Nothing waits for a debounce: the worker was idle at every move, so each one rendered.
    expect(render).toHaveBeenCalledTimes(3);
  });
});

describe('Result: background', () => {
  it('re-renders with the chosen estimate of the scene and keeps the rest of the look', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3));
    renderResult(fakeResult({ render }));
    fireEvent.change(screen.getByTestId('background-select'), {
      target: { value: 'mode' },
    });
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        ...FAKE_RESULT_DEFAULTS,
        background: 'mode',
      }),
    );
    expect(screen.getByTestId('background-select')).toHaveValue('mode');
  });
});

describe('Result: sliders for trailed movers', () => {
  it('speaks of people and trail length, with no blur and no light trails', () => {
    renderResult(fakeResult({ trailedMovers: true }));
    expect(screen.getByRole('slider', { name: 'People' })).toHaveValue('100');
    expect(screen.getByRole('slider', { name: 'Trail length' })).toHaveValue(
      '100',
    );
    expect(screen.getByRole('slider', { name: 'Glow' })).toHaveValue('0');
    expect(screen.queryByTestId('blur-slider')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Light trails' })).toBeNull();
  });

  it('re-renders with the trail length the slider shows', async () => {
    const render = vi.fn(async () => rgbaImage(4, 3));
    renderResult(fakeResult({ render, trailedMovers: true }));
    fireEvent.change(screen.getByTestId('trail-slider'), {
      target: { value: '30' },
    });
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith(
        expect.objectContaining({ trail: 0.3, ghostStrength: 1 }),
      ),
    );
  });
});

describe('Result: light trails', () => {
  it('switches the composite to light trails and back, keeping the sliders', async () => {
    const user = userEvent.setup();
    const render = vi.fn(async () => rgbaImage(4, 3));
    renderResult(fakeResult({ render }));
    const toggle = screen.getByRole('switch', { name: 'Light trails' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/brightest value/);
    await user.click(toggle);
    expect(toggle).toBeChecked();
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        ...FAKE_RESULT_DEFAULTS,
        trails: true,
        trail: 1,
      }),
    );
    fireEvent.change(screen.getByTestId('ghost-slider'), {
      target: { value: '100' },
    });
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        ...FAKE_RESULT_DEFAULTS,
        ghostStrength: 1,
        trails: true,
        trail: 1,
      }),
    );
    await user.click(toggle);
    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith({
        ...FAKE_RESULT_DEFAULTS,
        ghostStrength: 1,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    );
  });
});

describe('Result: compare', () => {
  it('toggles to the single photo and back, disabling the sliders meanwhile', async () => {
    const user = userEvent.setup();
    const composite = rgbaImage(4, 3, 100);
    const reference = rgbaImage(4, 3, 200);
    const render = vi.fn(async () => rgbaImage(4, 3, 1));
    const renderReference = vi.fn(async () => reference);
    renderResult(
      fakeResult({
        render,
        renderReference,
        opening: { params: FAKE_RESULT_DEFAULTS, image: composite },
      }),
    );
    await waitFor(() => expect(stubs.context.putImageData).toHaveBeenCalled());
    const toggle = screen.getByTestId('compare-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveAccessibleName('Compare with one photo');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('ghost-slider')).toBeDisabled();
    expect(screen.getByTestId('blur-slider')).toBeDisabled();
    expect(screen.getByTestId('glow-slider')).toBeDisabled();
    // The canvas shows the single photo now; saving it as the result would mislead.
    expect(screen.getByTestId('download')).toBeDisabled();
    await waitFor(() =>
      expect(drawnImages().at(-1)?.data).toBe(reference.data),
    );
    expect(screen.getByTestId('result-canvas')).toHaveAccessibleName(
      'One of the original photos',
    );

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('ghost-slider')).toBeEnabled();
    expect(screen.getByTestId('download')).toBeEnabled();
    await waitFor(() =>
      expect(drawnImages().at(-1)?.data).toBe(composite.data),
    );
    expect(screen.getByTestId('result-canvas')).toHaveAccessibleName(
      'Combined long-exposure image',
    );
    expect(renderReference).toHaveBeenCalledOnce();
    expect(render).not.toHaveBeenCalled();
  });

  it('shows the single photo while the image is pressed and the composite again on release', async () => {
    const composite = rgbaImage(4, 3, 100);
    const reference = rgbaImage(4, 3, 200);
    renderResult(
      fakeResult({
        renderReference: async () => reference,
        opening: { params: FAKE_RESULT_DEFAULTS, image: composite },
      }),
    );
    await waitFor(() => expect(stubs.context.putImageData).toHaveBeenCalled());
    const canvas = screen.getByTestId('result-canvas');

    fireEvent.pointerDown(canvas);
    await waitFor(() =>
      expect(drawnImages().at(-1)?.data).toBe(reference.data),
    );
    expect(screen.getByTestId('compare-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.pointerUp(canvas);
    await waitFor(() =>
      expect(drawnImages().at(-1)?.data).toBe(composite.data),
    );
  });

  it('keeps the composite on screen until the reference arrives', async () => {
    const user = userEvent.setup();
    const pending = deferred<RgbaImage>();
    renderResult(fakeResult({ renderReference: () => pending.promise }));
    await waitFor(() => expect(stubs.context.putImageData).toHaveBeenCalled());
    await user.click(screen.getByTestId('compare-toggle'));
    expect(stubs.context.putImageData).toHaveBeenCalledOnce();
    expect(screen.getByTestId('result-canvas')).toHaveAccessibleName(
      'Combined long-exposure image',
    );
  });
});
