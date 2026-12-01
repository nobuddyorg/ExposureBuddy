// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../../../i18n/I18nProvider';
import {
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from '../canvas.test-support';
import Viewer from './index';

// An 800 × 600 picture on a 200 × 150 stage: it fits at 25 %, with room to zoom to 100 %.
const STAGE = { width: 200, height: 150 };
const IMAGE = rgbaImage(800, 600, 90);

let stubs: CanvasStubs;
let stageSize = STAGE;

/** jsdom lays nothing out: only the stage reports a size. */
function stubStageSize() {
  const sized = (side: 'width' | 'height') =>
    function (this: HTMLElement) {
      return this.dataset.testid === 'viewer-stage' ? stageSize[side] : 0;
    };
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(sized('width'));
  const height = vi
    .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
    .mockImplementation(sized('height'));
  return () => {
    width.mockRestore();
    height.mockRestore();
  };
}

let restoreStage: () => void;

beforeEach(() => {
  localStorage.setItem('lang', 'en');
  stubs = installCanvasStubs();
  stageSize = STAGE;
  restoreStage = stubStageSize();
});

afterEach(() => {
  restoreStage();
  stubs.restore();
});

function renderViewer({ toggled = false } = {}) {
  const onClose = vi.fn();
  const toggle = vi.fn();
  render(
    <div id="app-root">
      <I18nProvider>
        <Viewer
          image={IMAGE}
          alt="Combined long-exposure image"
          compare={{ toggled, toggle }}
          onClose={onClose}
        />
      </I18nProvider>
    </div>,
  );
  return { onClose, toggle };
}

const zoom = () => screen.getByTestId('viewer-zoom');
const stage = () => screen.getByTestId('viewer-stage');
/** Where the picture sits, as `x y scale`; jsdom shortens `translate(x, 0px)` to `translate(x)`. */
const transform = () => {
  const { style } = screen.getByTestId('viewer-canvas');
  const [, x, y = '0', scale] =
    /translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\) scale\(([\d.]+)\)/.exec(
      style.transform,
    ) ?? [];
  return `${x} ${y} ${scale}`;
};

describe('Viewer: opening', () => {
  it('is a modal dialog over an inert page, with the picture fitted and centred', () => {
    renderViewer();
    const dialog = screen.getByRole('dialog', {
      name: 'The picture, full screen',
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription(/drag to move/);
    expect(document.getElementById('app-root')?.inert).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(zoom()).toHaveTextContent('25%');
    expect(transform()).toBe('0 0 0.25');
  });

  it('draws the picture it was handed, at its own size, without asking for another', () => {
    renderViewer();
    const canvas = screen.getByRole('img', {
      name: 'Combined long-exposure image',
    });
    expect(canvas).toHaveAttribute('width', '800');
    expect(canvas).toHaveAttribute('height', '600');
    expect(canvas.style.width).toBe('800px');
    expect(canvas.style.height).toBe('600px');
    const [[drawn]] = stubs.context.putImageData.mock.calls as [[ImageData]];
    expect(drawn.data).toBe(IMAGE.data);
  });

  it('starts the focus in the toolbar and keeps it there', () => {
    renderViewer();
    expect(screen.getByTestId('viewer-zoom-out')).toHaveFocus();
  });
});

describe('Viewer: zoom', () => {
  it('zooms with the buttons, never past 100 % or the fit, and says so', async () => {
    const user = userEvent.setup();
    renderViewer();
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
    expect(zoomOut).toHaveAttribute('aria-disabled', 'true');
    expect(zoomIn).toHaveAttribute('aria-disabled', 'false');

    await user.click(zoomIn);
    expect(zoom()).toHaveTextContent('31%');
    expect(zoomOut).toHaveAttribute('aria-disabled', 'false');

    for (let press = 0; press < 10; press += 1) await user.click(zoomIn);
    expect(zoom()).toHaveTextContent('100%');
    expect(zoomIn).toHaveAttribute('aria-disabled', 'true');

    await user.click(zoomOut);
    expect(zoom()).toHaveTextContent('80%');
    await user.click(
      screen.getByRole('button', { name: 'Show the whole picture' }),
    );
    expect(zoom()).toHaveTextContent('25%');
    expect(transform()).toBe('0 0 0.25');
  });

  it('zooms and moves by keyboard: + = − 0 and the arrows', async () => {
    const user = userEvent.setup();
    renderViewer();
    await user.keyboard('+');
    expect(zoom()).toHaveTextContent('31%');
    await user.keyboard('=');
    expect(zoom()).toHaveTextContent('39%');
    await user.keyboard('-');
    expect(zoom()).toHaveTextContent('31%');
    await user.keyboard('0');
    expect(zoom()).toHaveTextContent('25%');

    // At 50 % the picture is 400 × 300, centred on the 200 × 150 stage at (−100, −75).
    fireEvent.wheel(stage(), { deltaY: -300, clientX: 100, clientY: 75 });
    expect(transform()).toBe('-100 -75 0.5');
    await user.keyboard('{ArrowLeft}');
    expect(transform()).toBe('-80 -75 0.5');
    await user.keyboard('{ArrowUp}');
    expect(transform()).toBe('-80 -60 0.5');
  });

  it('leaves the browser its own zoom and keys a control already handled', () => {
    renderViewer();
    fireEvent.keyDown(window, { key: '+', ctrlKey: true });
    fireEvent.keyDown(window, { key: '+', metaKey: true });
    fireEvent.keyDown(window, { key: 'x' });
    const handled = new KeyboardEvent('keydown', {
      key: '+',
      cancelable: true,
    });
    handled.preventDefault();
    window.dispatchEvent(handled);
    expect(zoom()).toHaveTextContent('25%');
    expect(fireEvent.keyDown(window, { key: '+', cancelable: true })).toBe(
      false,
    );
    expect(zoom()).toHaveTextContent('31%');
  });

  it('zooms on the wheel about the pointer, and keeps the page from scrolling', () => {
    renderViewer();
    // Zooming to 100 % about the stage's top-left corner keeps the picture's corner there.
    const scrolled = fireEvent.wheel(stage(), {
      deltaY: -900,
      clientX: 0,
      clientY: 0,
    });
    expect(scrolled).toBe(false);
    expect(transform()).toBe('0 0 1');
    fireEvent.wheel(stage(), { deltaY: 9000, clientX: 0, clientY: 0 });
    expect(zoom()).toHaveTextContent('25%');
  });

  it('fits the picture again when the window changes size', () => {
    renderViewer();
    fireEvent.wheel(stage(), { deltaY: -300, clientX: 0, clientY: 0 });
    stageSize = { width: 400, height: 150 };
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(zoom()).toHaveTextContent('25%');
    expect(transform()).toBe('100 0 0.25');
  });
});

describe('Viewer: pointers', () => {
  const pointer = (id: number, x: number, y: number) => ({
    pointerId: id,
    clientX: x,
    clientY: y,
  });

  it('drags the picture with one pointer, and stops when it lifts or leaves', () => {
    renderViewer();
    fireEvent.wheel(stage(), { deltaY: -300, clientX: 100, clientY: 75 });
    fireEvent.pointerMove(stage(), pointer(1, 90, 70));
    expect(transform()).toBe('-100 -75 0.5');

    fireEvent.pointerDown(stage(), pointer(1, 100, 75));
    fireEvent.pointerMove(stage(), pointer(1, 130, 65));
    expect(transform()).toBe('-70 -85 0.5');
    fireEvent.pointerUp(stage(), pointer(1, 130, 65));
    fireEvent.pointerMove(stage(), pointer(1, 160, 65));
    expect(transform()).toBe('-70 -85 0.5');

    fireEvent.pointerDown(stage(), pointer(2, 100, 75));
    fireEvent.pointerLeave(stage(), pointer(2, 100, 75));
    fireEvent.pointerMove(stage(), pointer(2, 120, 75));
    fireEvent.pointerDown(stage(), pointer(3, 100, 75));
    fireEvent.pointerCancel(stage(), pointer(3, 100, 75));
    fireEvent.pointerMove(stage(), pointer(3, 120, 75));
    expect(transform()).toBe('-70 -85 0.5');
  });

  it('pinches with two pointers about their midpoint', () => {
    renderViewer();
    fireEvent.pointerDown(stage(), pointer(1, 75, 75));
    fireEvent.pointerDown(stage(), pointer(2, 125, 75));
    // The spread doubles from 50 to 100 px: 25 % becomes 50 %, about the new midpoint (75, 75).
    fireEvent.pointerMove(stage(), pointer(1, 25, 75));
    expect(transform()).toBe('-75 -75 0.5');
    fireEvent.pointerUp(stage(), pointer(1, 25, 75));
    // The finger left behind drags alone again.
    fireEvent.pointerMove(stage(), pointer(2, 115, 70));
    expect(transform()).toBe('-85 -80 0.5');
  });
});

describe('Viewer: leaving and comparing', () => {
  it('closes on Escape and on its close button', async () => {
    const user = userEvent.setup();
    const { onClose } = renderViewer();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Close full screen' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('offers compare, pressed as the result screen has it', async () => {
    const user = userEvent.setup();
    const { toggle } = renderViewer({ toggled: true });
    const button = screen.getByTestId('viewer-compare');
    expect(button).toHaveAccessibleName('Compare with one photo');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    await user.click(button);
    expect(toggle).toHaveBeenCalledOnce();
  });
});
