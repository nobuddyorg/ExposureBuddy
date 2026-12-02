import type { Locator } from '@playwright/test';

/** Whether a long press or a right click on `target` would open the browser's own menu: false where the app holds it shut. */
export function opensBrowserMenu(target: Locator): Promise<boolean> {
  return target.evaluate((element) =>
    element.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    ),
  );
}
