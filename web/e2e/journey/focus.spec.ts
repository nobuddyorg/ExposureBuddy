import { expect, test } from '../fixture';

import { focusIsOnTop, listBurst } from '../helpers';

test.use({ locale: 'en-GB' });

const PIPELINE_TIMEOUT = 120_000;
// From the last button back to the controls on the picture, on a phone as on a desktop; a few more and the page's end is reached.
const RESULT_STOPS = 18;
// Back over the settings and through the tiles of a burst that fills more than one screen.
const PICKER_STOPS = 40;

test.describe('keyboard focus', () => {
  test('is never hidden under the header or the picture while going back through the result', async ({
    on,
    page,
  }) => {
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-tiny'));
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    await app.result.do.openControls();

    await app.result.locators.buttons.newPhotos.focus();
    for (let stop = 1; stop <= RESULT_STOPS; stop += 1) {
      await page.keyboard.press('Shift+Tab');
      await expect.poll(() => focusIsOnTop(page), `stop ${stop}`).toBe(true);
    }
  });

  test('is never hidden in a long burst, and stays on the picker when its buttons change', async ({
    on,
    page,
  }) => {
    const app = on(page);
    await app.picker.do.open();
    await app.picker.locators.buttons.pick.focus();
    await app.picker.do.addPhotos(listBurst('burst-street'));
    await expect(app.picker.locators.buttons.pick).toBeFocused();
    await app.picker.do.addPhotos(listBurst('burst-crowd'));

    await app.picker.locators.buttons.combine.focus();
    for (const key of ['Shift+Tab', 'Tab'])
      for (let stop = 1; stop <= PICKER_STOPS; stop += 1) {
        await page.keyboard.press(key);
        await expect
          .poll(() => focusIsOnTop(page), `${key}, stop ${stop}`)
          .toBe(true);
      }

    await app.picker.do.clear();
    await expect(app.picker.locators.buttons.pick).toBeFocused();
  });
});
