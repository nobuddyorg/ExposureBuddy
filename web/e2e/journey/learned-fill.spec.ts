import { expect, test } from '../fixture';

import { listBurst } from '../helpers';

test.use({ locale: 'en-GB' });

// Four frames at low quality, then the model (about 56 MB from the local server) and one 512² section through it on one Wasm thread.
const FILL_TIMEOUT = 240_000;
const INVENTED =
  /^\d+(\.\d+)? % of the picture showed something moving in every photo, so no photo showed what is behind it: a learned model invented that part\.$/;

test.describe('what no photo showed', () => {
  test('is invented by the learned model when Remove asks for it, and the result says how much and outlines it', async ({
    on,
    page,
  }) => {
    test.setTimeout(FILL_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    // Someone sways in the middle of every frame: no frame shows what is behind them.
    await app.picker.do.addPhotos(listBurst('burst-crowd'));
    await app.picker.do.selectQuality('low');
    await expect(app.picker.locators.learnedFill).toHaveCount(0);
    await app.picker.do.selectMovers('remove');
    await expect(app.picker.locators.learnedFill).not.toBeChecked();
    await app.picker.do.inventUnseen();
    await app.picker.do.combine();

    const filling = app.progress.locators.stage.filter({
      hasText: /^(Loading the fill model|Inventing what no photo showed)$/,
    });
    await expect(filling).toBeVisible({ timeout: FILL_TIMEOUT });

    await expect(app.result()).toBeVisible({ timeout: FILL_TIMEOUT });
    await expect(app.result.locators.unseen).toHaveText(INVENTED);
    await expect(app.result.locators.fillError).toHaveCount(0);
    await expect(app.result.locators.canvas).toBeVisible();
    await expect(app.result.locators.inventedOverlay).toHaveCount(0);

    await app.result.do.toggleInvented();
    await expect(app.result.locators.invented).toBeChecked();
    await expect(app.result.locators.inventedOverlay).toBeVisible();
    await app.result.do.toggleInvented();
    await expect(app.result.locators.inventedOverlay).toHaveCount(0);
  });
});
