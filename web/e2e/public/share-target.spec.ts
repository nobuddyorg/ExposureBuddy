import { expect, test } from '../fixture';

import { listBurst } from '../helpers';

// The worker is what receives a share, so these specs need it controlling the page.
test.use({ locale: 'en-GB', serviceWorkers: 'allow' });

// Three 320 px frames through the pipeline at low quality, on a CI runner's worker pool.
const TINY_PIPELINE_TIMEOUT = 45_000;

test.describe('sharing photos to the app from another app', () => {
  test.beforeEach(async ({ on, page }) => {
    const app = on(page);
    await app.picker.do.open();
    await app.shareSheet.do.waitForWorker();
  });

  test('puts the shared burst in the picker, combines it, and forgets the share once taken', async ({
    on,
    page,
  }) => {
    test.setTimeout(TINY_PIPELINE_TIMEOUT * 2);
    const app = on(page);

    await app.shareSheet.do.share(listBurst('burst-tiny'));

    await expect(app.picker.locators.thumbnails).toHaveCount(3);
    await expect(app.picker.locators.count).toHaveText('3 photos');
    await expect(app.picker.locators.notice).toBeEmpty();
    // A thumbnail decodes after it is in the DOM (WebKit takes longest), so poll as combine.spec does.
    for (const index of [0, 1, 2])
      await expect
        .poll(() => app.picker.do.thumbnailNaturalWidth(index))
        .toBe(320);
    // The marker goes, so a reload does not look for the share again.
    expect(new URL(page.url()).search).toBe('');
    // The page a share opens is served by the worker like any other, isolation headers included.
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    expect(await app.shareSheet.do.storedShareCount()).toBe(0);

    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: TINY_PIPELINE_TIMEOUT });
    await expect(app.result.locators.stats).toContainText('3');
  });

  test('refuses what is not an image among the shared files, as the chooser does', async ({
    on,
    page,
  }) => {
    const app = on(page);
    const [first, second] = listBurst('burst-tiny');

    await app.shareSheet.do.share(
      [first, second],
      [{ name: 'notes.txt', type: 'text/plain', bytes: [104, 105] }],
    );

    await expect(app.picker.locators.thumbnails).toHaveCount(2);
    await expect(app.picker.locators.notice).toHaveText(
      'notes.txt is not an image and was left out.',
    );
  });

  test('says so when a share delivered no file', async ({ on, page }) => {
    const app = on(page);

    await app.shareSheet.do.share([]);

    await expect(app.picker.locators.notice).toHaveText(
      /No photo arrived from the share/,
    );
    await expect(app.picker.locators.thumbnails).toHaveCount(0);
  });

  test('deletes a share no page ever took on the next plain visit', async ({
    on,
    page,
  }) => {
    const app = on(page);
    await app.shareSheet.do.shareAndLeave(listBurst('burst-tiny'));
    expect(await app.shareSheet.do.storedShareCount()).toBe(3);

    await app.picker.do.open();

    await expect.poll(() => app.shareSheet.do.storedShareCount()).toBe(0);
    await expect(app.picker.locators.thumbnails).toHaveCount(0);
  });

  // Shared from the gallery where there is no signal: the worker and the cached shell need none.
  test('takes a share with the network gone', async ({
    on,
    page,
    context,
    baseURL,
    browserName,
  }) => {
    test.skip(
      browserName === 'webkit',
      "Playwright's WebKit reports an internal error on a navigation served by the service worker while offline",
    );
    const app = on(page);
    // setOffline misses the navigation a worker's redirect starts; refused requests reach the worker's fetches too.
    await context.route(`${new URL(baseURL!).origin}/**`, (route) =>
      route.abort('internetdisconnected'),
    );

    await app.shareSheet.do.share(listBurst('burst-tiny'));

    await expect(app.picker.locators.thumbnails).toHaveCount(3);
  });
});
