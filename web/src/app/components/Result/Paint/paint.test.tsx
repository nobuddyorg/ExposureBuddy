// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GHOSTS_EVERYWHERE,
  KEEP_GHOSTS,
  presetMask,
} from '../../../vision/stack/ghostMask';
import type {
  CompositeParams,
  GrayImage,
  RgbaImage,
} from '../../../vision/types';
import {
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from '../canvas.test-support';
import { FAKE_OPENING, fakeResult, renderResult } from '../result.test-support';

// 40 × 24 px: a grid of 10 × 6 cells, shown 100 × 60 px on screen, 10 screen pixels a cell.
const SIZE = { width: 40, height: 24 };
const GRID = { width: 10, height: 6 };
const BOX = { left: 0, top: 0, right: 100, bottom: 60, width: 100, height: 60 };

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  stubs = installCanvasStubs();
  // jsdom has no pointer capture and no layout.
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    BOX as DOMRect,
  );
});

afterEach(() => {
  stubs.restore();
  vi.restoreAllMocks();
});

function renderPainting() {
  const render = vi.fn<(params: CompositeParams) => Promise<RgbaImage>>(
    async () => rgbaImage(SIZE.width, SIZE.height, 100),
  );
  const view = renderResult(
    fakeResult({
      ...SIZE,
      render,
      opening: {
        params: FAKE_OPENING.params,
        image: rgbaImage(SIZE.width, SIZE.height, 50),
      },
    }),
  );
  return { ...view, render };
}

const surface = () => screen.getByTestId('paint-surface');
// The overlay is the one canvas drawn at the grid's size; the picture's own draws are the result's.
const lastTint = () =>
  stubs.context.putImageData.mock.calls
    .map(([drawn]) => drawn as ImageData)
    .filter((drawn) => drawn.width === GRID.width)
    .at(-1);
const lastMask = (render: ReturnType<typeof renderPainting>['render']) =>
  render.mock.lastCall?.[0].ghostMask;

/** The mask as rows of '#' (ghosts kept) and '.' (empty scene). */
function picture(mask: GrayImage | undefined): string[] {
  if (!mask) return [];
  return Array.from({ length: mask.height }, (_, y) =>
    Array.from(mask.data.subarray(y * mask.width, (y + 1) * mask.width))
      .map((cell) => (cell === KEEP_GHOSTS ? '#' : '.'))
      .join(''),
  );
}

const at = (x: number, y: number, pointerId = 1, isPrimary = true) => ({
  pointerId,
  isPrimary,
  clientX: x,
  clientY: y,
});

describe('Result: painting where the ghosts stay', () => {
  it('opens as a viewer: no paint surface, the full-screen hint, nothing to undo', () => {
    renderPainting();
    expect(screen.queryByTestId('paint-surface')).toBeNull();
    expect(screen.getByTestId('paint-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(
      screen.getByText(
        'Tap the image for full screen; press and hold it to compare it with one photo',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('paint-undo')).toBeDisabled();
    expect(screen.queryByTestId('brush-size')).toBeNull();
  });

  it('lays a surface over the picture in paint mode and draws the mask on it as a tint', async () => {
    const user = userEvent.setup();
    renderPainting();
    await user.click(screen.getByTestId('paint-toggle'));
    expect(screen.getByTestId('paint-toggle')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(surface()).toHaveAttribute('width', String(GRID.width));
    expect(surface()).toHaveAttribute('height', String(GRID.height));
    expect(surface()).toHaveAttribute('aria-hidden', 'true');
    expect(
      screen.getByText(
        'Paint over the picture with a finger or the mouse; switch painting off to open it full screen',
      ),
    ).toBeInTheDocument();
    const tint = lastTint();
    expect(tint?.height).toBe(GRID.height);
    // The opening mask keeps every ghost: nothing is tinted.
    expect(
      tint?.data.filter((_, index) => index % 4 === 3).every((a) => a === 0),
    ).toBe(true);

    await user.click(screen.getByTestId('paint-toggle'));
    expect(screen.queryByTestId('paint-surface')).toBeNull();
  });

  it('renders once per stroke, with the cells under it emptied and the rest kept', async () => {
    const user = userEvent.setup();
    const { render } = renderPainting();
    await user.click(screen.getByTestId('paint-toggle'));
    await user.selectOptions(screen.getByTestId('brush-size'), 'small');
    expect(screen.getByTestId('brush-empty')).toBeChecked();

    // A small brush on a 10-cell grid has a radius of 0.3 cells: one row of cells along the drag.
    fireEvent.pointerDown(surface(), at(5, 25));
    fireEvent.pointerMove(surface(), at(45, 25));
    fireEvent.pointerMove(surface(), at(45, 25, 2));
    expect(render).not.toHaveBeenCalled();
    fireEvent.pointerUp(surface(), at(45, 25));

    await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    expect(picture(lastMask(render))).toEqual([
      '##########',
      '##########',
      '.....#####',
      '##########',
      '##########',
      '##########',
    ]);
    // Painting changes the mask alone: the look stays as it was.
    expect(render.mock.lastCall?.[0]).toEqual({
      ...FAKE_OPENING.params,
      ghostMask: lastMask(render),
    });
  });

  it('ignores a second finger and moves or lifts of a pointer that never pressed', async () => {
    const user = userEvent.setup();
    const { render } = renderPainting();
    await user.click(screen.getByTestId('paint-toggle'));
    fireEvent.pointerMove(surface(), at(5, 5));
    fireEvent.pointerUp(surface(), at(5, 5));
    fireEvent.pointerDown(surface(), at(5, 5, 2, false));
    fireEvent.pointerUp(surface(), at(5, 5, 2, false));
    expect(render).not.toHaveBeenCalled();
    // A long press paints; it must not open the browser's menu over the picture.
    expect(fireEvent.contextMenu(surface())).toBe(false);
    // A cancelled stroke keeps what was painted, as a lifted one does.
    fireEvent.pointerDown(surface(), at(5, 5));
    fireEvent.pointerCancel(surface(), at(5, 5));
    await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    expect(picture(lastMask(render))[0][0]).toBe('.');
  });

  it('paints the ghosts back with the keep brush, larger with a larger size', async () => {
    const user = userEvent.setup();
    const { render } = renderPainting();
    await user.click(screen.getByTestId('preset-nowhere'));
    await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    await user.click(screen.getByTestId('paint-toggle'));
    await user.click(screen.getByTestId('brush-keep'));
    await user.selectOptions(screen.getByTestId('brush-size'), 'large');

    // A large brush has a radius of 1.2 cells: the cell under the dab and its four neighbours.
    fireEvent.pointerDown(surface(), at(55, 35));
    fireEvent.pointerUp(surface(), at(55, 35));
    await waitFor(() => expect(render).toHaveBeenCalledTimes(2));
    expect(picture(lastMask(render))).toEqual([
      '..........',
      '..........',
      '.....#....',
      '....###...',
      '.....#....',
      '..........',
    ]);
    const tint = lastTint();
    expect(tint?.data[(3 * GRID.width + 5) * 4 + 3]).toBe(0);
    expect(tint?.data[3]).toBeGreaterThan(0);
  });

  it('offers every preset from the keyboard, and undoes them in turn back to the opening mask', async () => {
    const user = userEvent.setup();
    const { render } = renderPainting();
    for (const preset of ['top', 'bottom', 'nowhere', 'everywhere'] as const) {
      screen.getByTestId(`preset-${preset}`).focus();
      await user.keyboard('{Enter}');
      await waitFor(() =>
        expect(lastMask(render)).toEqual(presetMask(GRID, preset)),
      );
    }
    expect(
      screen.getByRole('button', { name: 'Ghosts only in the top half' }),
    ).toBeVisible();

    const undo = screen.getByTestId('paint-undo');
    for (const preset of ['nowhere', 'bottom', 'top'] as const) {
      await user.click(undo);
      await waitFor(() =>
        expect(lastMask(render)).toEqual(presetMask(GRID, preset)),
      );
    }
    await user.click(undo);
    await waitFor(() => expect(lastMask(render)).toBe(GHOSTS_EVERYWHERE));
    expect(undo).toBeDisabled();
  });

  it('takes the surface away and disables the brush while comparing with one photo', async () => {
    const user = userEvent.setup();
    renderPainting();
    await user.click(screen.getByTestId('paint-toggle'));
    await user.click(screen.getByTestId('compare-toggle'));
    await waitFor(() =>
      expect(screen.queryByTestId('paint-surface')).toBeNull(),
    );
    expect(screen.getByTestId('paint-toggle')).toBeDisabled();
    expect(screen.getByTestId('brush-size')).toBeDisabled();
    expect(screen.getByTestId('preset-nowhere')).toBeDisabled();
    expect(screen.getByTestId('brush-keep')).toBeDisabled();
  });

  it('draws no tint where the browser gives the canvas no 2D context, and still paints', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const user = userEvent.setup();
    const { render } = renderPainting();
    await user.click(screen.getByTestId('paint-toggle'));
    fireEvent.pointerDown(surface(), at(5, 5));
    fireEvent.pointerUp(surface(), at(5, 5));
    await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
  });
});
