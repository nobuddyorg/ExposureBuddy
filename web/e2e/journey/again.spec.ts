import { expect, test } from '../fixture';

import { listBurst } from '../helpers';

test.use({ locale: 'en-GB' });

const BURST = 'burst-street';
const FRAME_COUNT = 12;
// Twelve 640 px frames through ORB, RANSAC and the stack, on a CI runner's worker pool.
const PIPELINE_TIMEOUT = 120_000;
// The model (about 83 MB from the local server) and every frame through it on one Wasm thread.
const MOVERS_TIMEOUT = 240_000;

type App = ReturnType<typeof import('../pages').createPageTree>;

/** The aligned count of the stats line, `11 of 12 photos aligned · …`. */
async function alignedCount(app: App): Promise<number> {
  const stats = (await app.result.locators.stats.textContent()) ?? '';
  return Number(/(\d+)\s+of\s+\d+/.exec(stats)?.[1]);
}

test.describe('another setting for the same photos', () => {
  test('goes back from the result with the photos and the settings kept, and combines again without matching the photos again', async ({
    on,
    page,
  }) => {
    test.setTimeout(PIPELINE_TIMEOUT * 3);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst(BURST));
    await expect(app.picker.locators.thumbnails).toHaveCount(FRAME_COUNT);
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    // A first run has nothing to take over.
    await expect(app.progress()).toBeVisible();
    await expect(app.progress.locators.reusedSteps).toHaveCount(0);
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    const firstAligned = await alignedCount(app);

    await app.result.do.changeSettings();
    await expect(app.picker()).toBeVisible();
    await expect(app.picker.locators.thumbnails).toHaveCount(FRAME_COUNT);
    await expect(app.picker.locators.quality).toHaveValue('low');
    await expect(app.picker.locators.movers).toHaveValue('classic');

    // Nothing is picked again: the same photos go straight back in.
    await app.picker.do.combine();
    await expect(app.progress()).toBeVisible();
    await expect(app.progress.locators.reusedSteps).toHaveText([
      'Photos aligned',
    ]);
    await expect(app.progress.locators.reusedSteps).toHaveAttribute(
      'data-step',
      'aligning',
    );
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    expect(await alignedCount(app)).toBe(firstAligned);

    await app.result.do.newPhotos();
    await expect(app.picker()).toBeVisible();
    await expect(app.picker.locators.thumbnails).toHaveCount(0);
  });

  test('removes the movers, then blurs them with a choice for people who stand about, taking the movers found before over', async ({
    on,
    page,
  }) => {
    test.setTimeout(MOVERS_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst(BURST));
    await expect(app.picker.locators.thumbnails).toHaveCount(FRAME_COUNT);
    await app.picker.do.selectQuality('low');
    await app.picker.do.selectMovers('remove');
    // Remove has nothing to do with people who stand about.
    await expect(app.picker.locators.standing).toHaveCount(0);
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: MOVERS_TIMEOUT });
    await expect(app.result.locators.stats).toContainText(String(FRAME_COUNT));
    // The movers are gone from the background, which the result opens on alone: the usual sliders, the ghosts at nothing.
    await expect(app.result.locators.sliders.trail).toHaveCount(0);
    await expect(app.result.locators.sliders.blur).toHaveCount(1);
    await expect(app.result.locators.sliders.ghost).toHaveValue('0');

    await app.result.do.changeSettings();
    await expect(app.picker.locators.movers).toHaveValue('remove');
    await expect(app.picker.locators.moversDetail).toHaveValue('fast');
    await app.picker.do.selectMovers('blur');
    await app.picker.do.selectStanding('strong');
    await app.picker.do.combine();
    await expect(app.progress.locators.reusedSteps).toHaveText([
      'Photos aligned',
      'People and vehicles found',
    ]);
    await expect(app.result()).toBeVisible({ timeout: MOVERS_TIMEOUT });
    await expect(app.result.locators.sliders.trail).toHaveCount(1);
  });
});
