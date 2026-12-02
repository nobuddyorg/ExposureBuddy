import { type Locator, type Page } from '@playwright/test';

interface Viewer {
  (): Locator;
  do: {
    canvasBox(): Promise<{ x: number; width: number }>;
    close(): Promise<void>;
    closeByKeyboard(): Promise<void>;
    drag(distance: number): Promise<void>;
    fit(): Promise<void>;
    fitByKeyboard(): Promise<void>;
    panRightByKeyboard(): Promise<void>;
    pinchOut(): Promise<void>;
    toggleCompare(): Promise<void>;
    wheelZoomIn(): Promise<void>;
    zoomIn(): Promise<void>;
    zoomInByKeyboard(): Promise<void>;
    zoomOut(): Promise<void>;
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

// Two fingers on the stage, as CSS px from its middle: each moves outward by this much along x.
const PINCH_START = 40;
const PINCH_SPREAD = 60;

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
  const stageMiddle = async () => {
    const box = await locators.stage.boundingBox();
    if (!box) throw new Error('The viewer stage is not on screen.');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const pointer = (type: string, pointerId: number, x: number, y: number) =>
    locators.stage.dispatchEvent(type, {
      pointerId,
      pointerType: 'touch',
      isPrimary: pointerId === 1,
      clientX: x,
      clientY: y,
    });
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
    // One pointer held down on the middle of the stage and moved `distance` CSS px sideways, as a mouse or a finger drags.
    drag: async (distance: number) => {
      const middle = await stageMiddle();
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x + distance, middle.y, { steps: 8 });
      await page.mouse.up();
    },
    fit: async () => {
      await locators.buttons.fit.click();
    },
    fitByKeyboard: async () => {
      await page.keyboard.press('0');
    },
    panRightByKeyboard: async () => {
      await page.keyboard.press('ArrowRight');
    },
    // Two fingers either side of the middle moving apart; dispatched, since Playwright has no multi-touch on every engine.
    pinchOut: async () => {
      const { x, y } = await stageMiddle();
      await pointer('pointerdown', 1, x - PINCH_START, y);
      await pointer('pointerdown', 2, x + PINCH_START, y);
      await pointer('pointermove', 1, x - PINCH_START - PINCH_SPREAD, y);
      await pointer('pointermove', 2, x + PINCH_START + PINCH_SPREAD, y);
      await pointer('pointerup', 1, x - PINCH_START - PINCH_SPREAD, y);
      await pointer('pointerup', 2, x + PINCH_START + PINCH_SPREAD, y);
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
    zoomIn: async () => {
      await locators.buttons.zoomIn.click();
    },
    zoomInByKeyboard: async () => {
      await page.keyboard.press('+');
    },
    zoomOut: async () => {
      await locators.buttons.zoomOut.click();
    },
    // The toolbar's "45%" (English) or "45 %" (German) as a number.
    zoomPercent: async () =>
      Number(/\d+/.exec((await locators.zoom.textContent()) ?? '')?.[0]),
  };
  return Object.assign(() => root, { locators, do: interactions });
}
