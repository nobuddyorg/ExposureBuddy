import { type Locator, type Page } from '@playwright/test';

interface Viewer {
  (): Locator;
  do: {
    canvasBox(): Promise<{ x: number; width: number }>;
    close(): Promise<void>;
    closeByKeyboard(): Promise<void>;
    fitByKeyboard(): Promise<void>;
    panRightByKeyboard(): Promise<void>;
    toggleCompare(): Promise<void>;
    wheelZoomIn(): Promise<void>;
    zoomInByKeyboard(): Promise<void>;
    zoomPercent(): Promise<number>;
  };
  locators: {
    buttons: {
      close: Locator;
      compare: Locator;
      fit: Locator;
      zoomIn: Locator;
      zoomOut: Locator;
    };
    canvas: Locator;
    stage: Locator;
    zoom: Locator;
  };
}

/** The result's full-screen view; opened from the result screen (result.ts). */
export function initViewer(page: Page): Viewer {
  const root = page.getByTestId('viewer');
  const locators = {
    buttons: {
      close: page.getByTestId('viewer-close'),
      compare: page.getByTestId('viewer-compare'),
      fit: page.getByTestId('viewer-fit'),
      zoomIn: page.getByTestId('viewer-zoom-in'),
      zoomOut: page.getByTestId('viewer-zoom-out'),
    },
    canvas: page.getByTestId('viewer-canvas'),
    stage: page.getByTestId('viewer-stage'),
    zoom: page.getByTestId('viewer-zoom'),
  };
  const interactions = {
    // The layout box, unclipped: Playwright's boundingBox() cuts it to the viewport on a mobile device.
    canvasBox: () =>
      locators.canvas.evaluate((element) => {
        const { x, width } = element.getBoundingClientRect();
        return { x, width };
      }),
    close: async () => {
      await locators.buttons.close.click();
    },
    closeByKeyboard: async () => {
      await page.keyboard.press('Escape');
    },
    fitByKeyboard: async () => {
      await page.keyboard.press('0');
    },
    panRightByKeyboard: async () => {
      await page.keyboard.press('ArrowRight');
    },
    toggleCompare: async () => {
      await locators.buttons.compare.click();
    },
    // One scroll up over the middle of the picture, dispatched: Playwright has no mouse wheel on mobile WebKit.
    wheelZoomIn: async () => {
      const box = await locators.stage.boundingBox();
      if (!box) throw new Error('The viewer stage is not on screen.');
      await locators.stage.dispatchEvent('wheel', {
        deltaY: -300,
        clientX: box.x + box.width / 2,
        clientY: box.y + box.height / 2,
      });
    },
    zoomInByKeyboard: async () => {
      await page.keyboard.press('+');
    },
    // The toolbar's "45%" (English) or "45 %" (German) as a number.
    zoomPercent: async () =>
      Number(/\d+/.exec((await locators.zoom.textContent()) ?? '')?.[0]),
  };
  return Object.assign(() => root, { locators, do: interactions });
}
