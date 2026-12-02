import { expect, type Locator, type Page } from '@playwright/test';

import { opensBrowserMenu } from './menu';
import { redrawnAfter } from './redraw';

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
    opensBrowserMenu(): Promise<boolean>;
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
  const redrawn = (change: () => Promise<void>) => redrawnAfter(canvas, change);
  const interactions = {
    opensBrowserMenu: () => opensBrowserMenu(locators.surface),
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
      await redrawn(async () => {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: STROKE_STEPS });
        await page.mouse.up();
      });
    },
    // Returns once the picture is drawn without the last stroke or preset, so that must have changed it.
    undo: async () => {
      await redrawn(() => locators.undo.click());
    },
    // The keyboard's way to a mask: focus the preset's button and press Enter; the preset must change the picture.
    applyPresetByKeyboard: async (preset: Preset) => {
      await openControls();
      await locators.presets[preset].focus();
      await redrawn(() => page.keyboard.press('Enter'));
    },
  };
  return Object.assign(() => page.getByTestId('paint-toggle'), {
    locators,
    do: interactions,
  });
}
