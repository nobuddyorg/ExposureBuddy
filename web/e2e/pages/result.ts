import {
  type Download,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

import type { DecodedPng } from '../png';
import { opensBrowserMenu } from './menu';
import { canvasDigest } from './redraw';

type Slider = 'ghost' | 'blur' | 'glow' | 'people' | 'trail';
type Background = 'median' | 'trimmed' | 'clipped' | 'mode';
type Effect = 'motion' | 'smear' | 'liquid' | 'smoke';

interface Result {
  (): Locator;
  do: {
    canvasDigest(): Promise<number>;
    canvasPixels(): Promise<DecodedPng>;
    download(): Promise<Download>;
    drawnOnArrival(): Promise<number>;
    holdCompare(): Promise<void>;
    openControls(): Promise<void>;
    openFullScreen(): Promise<void>;
    openFullScreenByKeyboard(): Promise<void>;
    opensBrowserMenu(): Promise<boolean>;
    scrollToLastSlider(): Promise<void>;
    scrollToTop(): Promise<void>;
    releaseCompare(): Promise<void>;
    selectEffect(effect: Effect): Promise<void>;
    share(): Promise<void>;
    showStrengthHelp(): Promise<void>;
    shareSavingInstead(): Promise<Download>;
    selectBackground(mode: Background): Promise<void>;
    setSlider(slider: Slider, fraction: number): Promise<void>;
    setAngle(fraction: number): Promise<void>;
    setGrow(fraction: number): Promise<void>;
    setStrength(fraction: number): Promise<void>;
    changeSettings(): Promise<void>;
    newPhotos(): Promise<void>;
    toggleCompare(): Promise<void>;
    toggleInvented(): Promise<void>;
    toggleTrails(): Promise<void>;
    watchCanvasArrival(): Promise<void>;
  };
  locators: {
    buttons: {
      adjust: Locator;
      compare: Locator;
      download: Locator;
      fullScreen: Locator;
      share: Locator;
      strengthInfo: Locator;
      changeSettings: Locator;
      newPhotos: Locator;
    };
    angle: Locator;
    background: Locator;
    canvas: Locator;
    effect: Locator;
    fillError: Locator;
    grow: Locator;
    invented: Locator;
    inventedOverlay: Locator;
    skipped: Locator;
    unreadable: Locator;
    blurred: Locator;
    status: Locator;
    sliders: Record<Slider, Locator>;
    stats: Locator;
    strength: Locator;
    strengthHelp: Locator;
    trails: Locator;
    unseen: Locator;
  };
}

/** Where `watchCanvasArrival` leaves the share of the canvas that was drawn when it entered the page. */
type ArrivalWindow = Window & { resultCanvasArrival?: Promise<number> };

/** Sets a range input's value through the prototype setter, so React's value tracker sees the change; false when already there. */
function setRangeValue(input: Locator, fraction: number) {
  return input.evaluate((element, value) => {
    const range = element as HTMLInputElement;
    const min = Number(range.min || 0);
    const max = Number(range.max || 100);
    const next = String(min + (max - min) * value);
    if (range.value === next) return false;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(range, next);
    range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, fraction);
}

/** The screen with the composite and its sliders. */
export function initResult(page: Page): Result {
  const root = page
    .getByRole('main')
    .filter({ has: page.getByTestId('result-canvas') });
  const locators = {
    angle: page.getByTestId('angle-slider'),
    background: page.getByTestId('background-select'),
    buttons: {
      adjust: page.getByTestId('adjust-toggle'),
      compare: page.getByTestId('compare-toggle'),
      download: page.getByTestId('download'),
      fullScreen: page.getByTestId('open-viewer'),
      share: page.getByTestId('share'),
      strengthInfo: page.getByTestId('strength-slider-info'),
      changeSettings: page.getByTestId('change-settings'),
      newPhotos: page.getByTestId('new-photos'),
    },
    canvas: page.getByTestId('result-canvas'),
    effect: page.getByTestId('effect-select'),
    fillError: page.getByTestId('result-fill-error'),
    invented: page.getByTestId('invented-toggle'),
    inventedOverlay: page.getByTestId('invented-overlay'),
    skipped: page.getByTestId('result-skipped'),
    unreadable: page.getByTestId('result-unreadable'),
    blurred: page.getByTestId('result-blurred'),
    status: page.getByTestId('export-status'),
    sliders: {
      ghost: page.getByTestId('ghost-slider'),
      blur: page.getByTestId('blur-slider'),
      glow: page.getByTestId('glow-slider'),
      people: page.getByTestId('people-slider'),
      trail: page.getByTestId('trail-slider'),
    },
    stats: page.getByTestId('result-stats'),
    grow: page.getByTestId('grow-slider'),
    strength: page.getByTestId('strength-slider'),
    strengthHelp: page.getByTestId('strength-slider-help'),
    trails: page.getByTestId('trails-toggle'),
    unseen: page.getByTestId('result-unseen'),
  };
  // A large picture shows a preview first; the canvas is busy until the full-size picture of the change is drawn.
  const waitForFullSize = () =>
    expect(locators.canvas).toHaveAttribute('aria-busy', 'false', {
      timeout: 60_000,
    });
  // The picture re-renders in a worker: wait for a change, for the full size, then for two identical reads of it.
  const waitForRender = async (previousDigest: number) => {
    await expect
      .poll(() => canvasDigest(locators.canvas), { timeout: 15_000 })
      .not.toBe(previousDigest);
    await waitForFullSize();
    await expect
      .poll(async () => {
        const first = await canvasDigest(locators.canvas);
        const second = await canvasDigest(locators.canvas);
        return first === second;
      })
      .toBe(true);
  };
  // A headless save dialog never resolves: without it the app takes the `<a download>` path, which Playwright can observe.
  const withoutSaveDialog = () =>
    page.evaluate(() =>
      Object.defineProperty(window, 'showSaveFilePicker', {
        value: undefined,
      }),
    );
  const interactions = {
    canvasDigest: () => canvasDigest(locators.canvas),
    // The backing store, not the CSS size: what the pipeline drew, at its resolution.
    canvasPixels: () =>
      locators.canvas.evaluate((element) => {
        const context = (element as HTMLCanvasElement).getContext('2d');
        if (!context) throw new Error('result canvas has no 2d context');
        const { width, height } = element as HTMLCanvasElement;
        const image = context.getImageData(0, 0, width, height);
        return { width: image.width, height: image.height, data: image.data };
      }),
    download: async () => {
      await withoutSaveDialog();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        locators.buttons.download.click(),
      ]);
      return download;
    },
    // Call before the run starts: the canvas is read in the same task that adds it, before anything could draw on it later.
    watchCanvasArrival: () =>
      page.evaluate(() => {
        (window as ArrivalWindow).resultCanvasArrival = new Promise(
          (resolve) => {
            const observer = new MutationObserver(() => {
              const canvas = document.querySelector<HTMLCanvasElement>(
                '[data-testid="result-canvas"]',
              );
              if (!canvas) return;
              observer.disconnect();
              const context = canvas.getContext('2d');
              if (!context) throw new Error('result canvas has no 2d context');
              const { data } = context.getImageData(
                0,
                0,
                canvas.width,
                canvas.height,
              );
              let opaque = 0;
              for (let alpha = 3; alpha < data.length; alpha += 4)
                if (data[alpha] === 255) opaque += 1;
              resolve(opaque / (canvas.width * canvas.height));
            });
            observer.observe(document.body, { childList: true, subtree: true });
          },
        );
      }),
    // The share of the canvas, 0–1, that held a drawn pixel the moment it entered the page.
    drawnOnArrival: async () => {
      const arrival = await page.evaluate(
        () => (window as ArrivalWindow).resultCanvasArrival,
      );
      if (arrival === undefined)
        throw new Error('call watchCanvasArrival before the run starts');
      return arrival;
    },
    // On a phone the sliders sit behind the "Adjust the look" bar; on a desktop the bar is not there.
    openControls: async () => {
      const bar = locators.buttons.adjust;
      if (
        (await bar.isVisible()) &&
        (await bar.getAttribute('aria-expanded')) === 'false'
      )
        await bar.click();
    },
    // A quick click on the picture, as a tap: a press held longer compares instead.
    openFullScreen: async () => {
      await locators.canvas.click();
    },
    opensBrowserMenu: () => opensBrowserMenu(locators.canvas),
    openFullScreenByKeyboard: async () => {
      await locators.buttons.fullScreen.focus();
      await page.keyboard.press('Enter');
    },
    // Until the last slider shows at the foot of the screen, as a thumb would scroll to it; the ghost brush's card lies further down.
    scrollToLastSlider: async () => {
      await locators.sliders.glow.evaluate((element) =>
        element.scrollIntoView({ block: 'end' }),
      );
    },
    // Back to the top, where the header covers none of the controls.
    scrollToTop: async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
    },
    holdCompare: async () => {
      await locators.canvas.hover();
      await page.mouse.down();
    },
    releaseCompare: async () => {
      await page.mouse.up();
    },
    // `fraction` is 0–1 of the input's own range; returns once the canvas shows the new value.
    setSlider: async (slider: Slider, fraction: number) => {
      const before = await canvasDigest(locators.canvas);
      const changed = await setRangeValue(locators.sliders[slider], fraction);
      if (changed) await waitForRender(before);
    },
    // Returns once the canvas shows the other effect.
    selectEffect: async (effect: Effect) => {
      await interactions.openControls();
      const before = await canvasDigest(locators.canvas);
      await locators.effect.selectOption(effect);
      await waitForRender(before);
    },
    // `fraction` is 0–1 of the strength slider's range; returns once the canvas shows the new strength.
    setStrength: async (fraction: number) => {
      await interactions.openControls();
      const before = await canvasDigest(locators.canvas);
      const changed = await setRangeValue(locators.strength, fraction);
      if (changed) await waitForRender(before);
    },
    // `fraction` is 0–1 of the direction slider's range; returns once the canvas shows the streaks turned.
    setAngle: async (fraction: number) => {
      await interactions.openControls();
      const before = await canvasDigest(locators.canvas);
      const changed = await setRangeValue(locators.angle, fraction);
      if (changed) await waitForRender(before);
    },
    // `fraction` is 0–1 of the outline slider's range; returns once the canvas shows the grown mask.
    setGrow: async (fraction: number) => {
      await interactions.openControls();
      const before = await canvasDigest(locators.canvas);
      const changed = await setRangeValue(locators.grow, fraction);
      if (changed) await waitForRender(before);
    },
    // Modes can render identical pixels on a simple scene, so wait for the canvas to hold still instead of to change.
    selectBackground: async (mode: Background) => {
      await interactions.openControls();
      await locators.background.selectOption(mode);
      await waitForFullSize();
      let previous = -1;
      await expect
        .poll(
          async () => {
            const digest = await canvasDigest(locators.canvas);
            const settled = digest === previous;
            previous = digest;
            return settled;
          },
          { intervals: [250], timeout: 15_000 },
        )
        .toBe(true);
    },
    // Returns when the click landed; the share sheet itself is the browser's (helpers.ts records it).
    share: async () => {
      await locators.buttons.share.click();
    },
    // A share sheet that turns the image down: the app saves it instead, and this returns that download.
    shareSavingInstead: async () => {
      await withoutSaveDialog();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        locators.buttons.share.click(),
      ]);
      return download;
    },
    // The info button beside the slider's value; on a phone the slider sits behind the "Adjust the look" bar.
    showStrengthHelp: async () => {
      await interactions.openControls();
      await locators.buttons.strengthInfo.click();
    },
    // Back to the picker with the photos and the settings as they were.
    changeSettings: async () => {
      await locators.buttons.changeSettings.click();
    },
    // Back to an empty picker.
    newPhotos: async () => {
      await locators.buttons.newPhotos.click();
    },
    toggleCompare: async () => {
      await locators.buttons.compare.click();
    },
    toggleInvented: async () => {
      await locators.invented.click();
    },
    // Returns once the canvas shows the other look.
    toggleTrails: async () => {
      await interactions.openControls();
      const before = await canvasDigest(locators.canvas);
      await locators.trails.click();
      await waitForRender(before);
    },
  };
  return Object.assign(() => root, { locators, do: interactions });
}
