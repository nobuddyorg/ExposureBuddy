import { expect, test } from '../fixture';

import {
  leaveIsGuarded,
  listBurst,
  recordWakeLocks,
  wakeLocks,
} from '../helpers';

test.use({ locale: 'en-GB' });

const PIPELINE_TIMEOUT = 120_000;
// A few frames are enough to reach the result; the journey spec covers the full burst.
const FRAME_COUNT = 4;

test.describe('keeping a run and its result', () => {
  test('holds the screen on while combining and guards an unsaved result', async ({
    on,
    page,
  }) => {
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    await recordWakeLocks(page);
    const app = on(page);
    await app.picker.do.open();
    expect(await leaveIsGuarded(page), 'picker').toBe(false);

    await app.picker.do.addPhotos(
      listBurst('burst-street').slice(0, FRAME_COUNT),
    );
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });

    // Only a running pipeline asks for the lock, and the result screen gives it back.
    const locks = await wakeLocks(page);
    expect(locks.requested, 'locks asked for').toBeGreaterThanOrEqual(1);
    expect(locks.held, 'locks still held').toBe(0);

    expect(await leaveIsGuarded(page), 'unsaved result').toBe(true);
    await app.result.do.download();
    await expect
      .poll(() => leaveIsGuarded(page), { message: 'saved result' })
      .toBe(false);

    // Another look is another picture, and that one is not saved.
    await app.result.do.openControls();
    await app.result.do.setSlider('ghost', 1);
    await expect(app.result.locators.status).toBeEmpty();
    expect(await leaveIsGuarded(page), 'changed after the save').toBe(true);
  });

  test('asks before the privacy link takes an unsaved result away', async ({
    on,
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'only Chromium is known to raise the beforeunload dialog under Playwright; the guard itself is asserted above for every engine',
    );
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-tiny'));
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });

    // Answered as it comes up: the click that raised the question waits for the answer.
    const questions: string[] = [];
    page.once('dialog', async (dialog) => {
      questions.push(dialog.type());
      await dialog.dismiss();
    });
    await app.privacy.do.leaveFromFooter();
    await expect.poll(() => questions).toEqual(['beforeunload']);
    await expect(app.result.locators.canvas).toBeVisible();
    await expect(app.privacy()).toHaveCount(0);
  });
});
