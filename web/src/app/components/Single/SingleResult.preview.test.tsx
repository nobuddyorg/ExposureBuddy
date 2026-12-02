// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SingleResult as Result } from '../../exposure/runSingle';
import { I18nProvider } from '../../i18n/I18nProvider';
import { DEFAULT_SINGLE_PARAMS } from '../../vision/effects/effectParams';
import type { RgbaImage } from '../../vision/types';
import {
  deferred,
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from '../Result/canvas.test-support';
import SingleResult from './SingleResult';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  stubs = installCanvasStubs();
});

afterEach(() => stubs.restore());

function renderWithPreview() {
  const full = deferred<RgbaImage>();
  const renderFull = vi.fn(() => full.promise);
  const renderPreview = vi.fn(async () => rgbaImage(4, 3, 70));
  const result: Result = {
    width: 8,
    height: 6,
    people: { width: 8, height: 6, instances: [] },
    opening: { params: DEFAULT_SINGLE_PARAMS, image: rgbaImage(8, 6, 50) },
    render: renderFull,
    preview: renderPreview,
    renderReference: vi.fn(async () => rgbaImage(8, 6, 200)),
    dispose: vi.fn(),
  };
  render(
    <I18nProvider>
      <SingleResult
        result={result}
        onChangeSettings={vi.fn()}
        onNewPhotos={vi.fn()}
        shotDate={{ kind: 'undated' }}
      />
    </I18nProvider>,
  );
  return { renderFull, renderPreview, full };
}

const canvas = () => screen.getByTestId('result-canvas');

describe('SingleResult with a preview', () => {
  it('stretches the preview over the full-size canvas at once, and keeps save, share and full screen for the full size', async () => {
    const { renderFull, renderPreview, full } = renderWithPreview();
    expect(canvas()).toHaveAttribute('aria-busy', 'false');
    fireEvent.change(screen.getByTestId('strength-slider'), {
      target: { value: '80' },
    });
    const moved = { ...DEFAULT_SINGLE_PARAMS, strength: 0.8 };
    expect(renderPreview).toHaveBeenCalledExactlyOnceWith(moved);
    await waitFor(() => expect(stubs.context.drawImage).toHaveBeenCalled());
    expect(canvas()).toHaveAttribute('width', '8');
    expect(canvas()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('download')).toBeDisabled();
    expect(screen.getByTestId('open-viewer')).toBeDisabled();
    expect(screen.getByTestId('export-status')).toHaveTextContent(
      'Drawing the picture at full size',
    );
    fireEvent.pointerDown(canvas());
    fireEvent.pointerUp(canvas());
    expect(screen.queryByTestId('viewer')).toBeNull();

    await waitFor(() =>
      expect(renderFull).toHaveBeenCalledExactlyOnceWith(moved),
    );
    const large = rgbaImage(8, 6, 90);
    full.resolve(large);
    await waitFor(() => expect(canvas()).toHaveAttribute('aria-busy', 'false'));
    const [drawn] = stubs.context.putImageData.mock.calls.at(-1) as [ImageData];
    expect(drawn.data).toBe(large.data);
    expect(screen.getByTestId('download')).toBeEnabled();
    expect(screen.getByTestId('open-viewer')).toBeEnabled();
    expect(screen.getByTestId('export-status')).toHaveTextContent('');
    fireEvent.pointerDown(canvas());
    fireEvent.pointerUp(canvas());
    expect(screen.getByTestId('viewer')).toBeVisible();
  });
});
