import { expect, type Locator, type Page } from '@playwright/test';

import { opensBrowserMenu } from './menu';
import { redrawnAfter } from './redraw';

/** A point on the picture as fractions of its width and height, 0–1. */
interface Spot {
  readonly x: number;
  readonly y: number;
}

interface People {
  (): Locator;
  do: {
    hide(): Promise<void>;
    opensBrowserMenu(): Promise<boolean>;
    show(): Promise<void>;
    tapAt(spot: Spot): Promise<void>;
    toggleByKeyboard(index: number): Promise<void>;
  };
  locators: {
    persons: Locator;
    surface: Locator;
    toggle: Locator;
  };
}

/** The single-photo result's corrections: the detection over the picture, and the people listed among the controls. */
export function initPeople(page: Page): People {
  const canvas = page.getByTestId('result-canvas');
  const locators = {
    persons: page.getByTestId('person-toggle'),
    surface: page.getByTestId('people-surface'),
    toggle: page.getByTestId('people-toggle'),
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
  const interactions = {
    opensBrowserMenu: () => opensBrowserMenu(locators.surface),
    hide: async () => {
      await openControls();
      if ((await locators.toggle.getAttribute('aria-pressed')) === 'true')
        await locators.toggle.click();
    },
    show: async () => {
      await openControls();
      if ((await locators.toggle.getAttribute('aria-pressed')) === 'false')
        await locators.toggle.click();
      await expect(locators.surface).toBeVisible();
    },
    // A click on the detection laid over the picture, as a tap; returns once the picture without or with that person is drawn.
    tapAt: async (spot: Spot) => {
      await locators.surface.scrollIntoViewIfNeeded();
      // The layout box, unclipped: Playwright's boundingBox() cuts it to the viewport on a mobile device.
      const box = await locators.surface.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      });
      await redrawnAfter(canvas, () =>
        page.mouse.click(
          box.x + spot.x * box.width,
          box.y + spot.y * box.height,
        ),
      );
    },
    // The keyboard's way: focus the person's button in the list and press Space; the picture must change.
    toggleByKeyboard: async (index: number) => {
      await openControls();
      await locators.persons.nth(index).focus();
      await redrawnAfter(canvas, () => page.keyboard.press('Space'));
    },
  };
  return Object.assign(() => page.getByTestId('people-toggle'), {
    locators,
    do: interactions,
  });
}
