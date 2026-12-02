import { expect, type Locator, type Page } from '@playwright/test';

type Brush = 'keep' | 'empty';
type BrushSize = 'small' | 'medium' | 'large';
type Preset = 'everywhere' | 'nowhere' | 'top' | 'bottom';

/** A point on the picture as fractions of its width and height, 0–1. */
interface Spot {
  readonly x: number;
  readonly y: number;
}

interface Paint {
  (): Locator;
  do: {
    applyPresetByKeyboard(preset: Preset): Promise<void>;
    selectBrush(brush: Brush): Promise<void>;
    selectBrushSize(size: BrushSize): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    stroke(from: Spot, to: Spot): Promise<void>;
    undo(): Promise<void>;
  };
  locators: {
    brush: Record<Brush, Locator>;
    brushSize: Locator;
    presets: Record<Preset, Locator>;
    surface: Locator;
    toggle: Locator;
    undo: Locator;
  };
}

// Steps of the pointer between the two ends: a drag, not a jump, as a finger paints.
const STROKE_STEPS = 12;

/** The result screen's ghost brush: its card among the controls, and the surface laid over the picture while painting. */
export function initPaint(page: Page): Paint {
  const canvas = page.getByTestId('result-canvas');
  const locators = {
    brush: {
      keep: page.getByTestId('brush-keep'),
      empty: page.getByTestId('brush-empty'),
    },
    brushSize: page.getByTestId('brush-size'),
    presets: {
      everywhere: page.getByTestId('preset-everywhere'),
      nowhere: page.getByTestId('preset-nowhere'),
      top: page.getByTestId('preset-top'),
      bottom: page.getByTestId('preset-bottom'),
    },
    surface: page.getByTestId('paint-surface'),
    toggle: page.getByTestId('paint-toggle'),
    undo: page.getByTestId('paint-undo'),
  };
  // On a phone the card sits behind the "Adjust the look" bar; on a desktop the bar is not there.
  const openControls = async () => {
    const bar = page.getByTestId('adjust-toggle');
    if (
      (await bar.isVisible()) &&
      (await bar.getAttribute('aria-expanded')) === 'false'
    )
      await bar.click();
  };
  const digest = () =>
    canvas.evaluate((element) => {
      const context = (element as HTMLCanvasElement).getContext('2d');
      if (!context) throw new Error('result canvas has no 2d context');
      const { width, height } = element as HTMLCanvasElement;
      const { data } = context.getImageData(0, 0, width, height);
      let hash = 2166136261;
      for (let index = 0; index < data.length; index += 1)
        hash = Math.imul(hash ^ data[index], 16777619);
      return hash >>> 0;
    });
  // Every change here redraws the picture in the worker: wait for it to change, for the full size, then for it to hold still.
  const redrawnAfter = async (change: () => Promise<void>) => {
    const before = await digest();
    await change();
    await expect.poll(digest, { timeout: 15_000 }).not.toBe(before);
    await expect(canvas).toHaveAttribute('aria-busy', 'false', {
      timeout: 60_000,
    });
    await expect
      .poll(async () => (await digest()) === (await digest()))
      .toBe(true);
  };
  const interactions = {
    start: async () => {
      await openControls();
      if ((await locators.toggle.getAttribute('aria-pressed')) === 'false')
        await locators.toggle.click();
      await expect(locators.surface).toBeVisible();
    },
    stop: async () => {
      if ((await locators.toggle.getAttribute('aria-pressed')) === 'true')
        await locators.toggle.click();
      await expect(locators.surface).toHaveCount(0);
    },
    selectBrush: async (brush: Brush) => {
      await locators.brush[brush].check();
    },
    selectBrushSize: async (size: BrushSize) => {
      await locators.brushSize.selectOption(size);
    },
    // A real mouse drag across the surface; returns once the picture of the stroke is drawn, so the stroke must change it.
    stroke: async (from: Spot, to: Spot) => {
      await locators.surface.scrollIntoViewIfNeeded();
      // The layout box, unclipped: Playwright's boundingBox() cuts it to the viewport on a mobile device.
      const box = await locators.surface.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      });
      const onScreen = (spot: Spot) => ({
        x: box.x + spot.x * box.width,
        y: box.y + spot.y * box.height,
      });
      const start = onScreen(from);
      const end = onScreen(to);
      await redrawnAfter(async () => {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: STROKE_STEPS });
        await page.mouse.up();
      });
    },
    // Returns once the picture is drawn without the last stroke or preset, so that must have changed it.
    undo: async () => {
      await redrawnAfter(() => locators.undo.click());
    },
    // The keyboard's way to a mask: focus the preset's button and press Enter; the preset must change the picture.
    applyPresetByKeyboard: async (preset: Preset) => {
      await openControls();
      await locators.presets[preset].focus();
      await redrawnAfter(() => page.keyboard.press('Enter'));
    },
  };
  return Object.assign(() => page.getByTestId('paint-toggle'), {
    locators,
    do: interactions,
  });
}
