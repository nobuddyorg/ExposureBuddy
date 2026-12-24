import { readFileSync } from 'node:fs';

import { expect, test } from '../fixture';

import { expectNoSeriousA11yViolations } from '../axe';
import { fixturePath, recordShares, shares } from '../helpers';
import { jpegSize } from '../jpeg';

test.use({ locale: 'en-GB' });

// Reduced motion: axe otherwise samples a fading screen mid-transition and reports blended colours as a contrast failure.
test.use({ reducedMotion: 'reduce' });

// The first run downloads about 69 MB from the local server and runs the model on Wasm on a CI runner.
const SINGLE_TIMEOUT = 120_000;
const CACHE_PREFIX = 'exposurebuddy-ml';
// The model, and the loader and binary of ONNX Runtime Web's plain build, which browsers without a GPU get, all served from ml/ and kept for offline use.
const ML_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'rfdetr-seg-small.q8.onnx',
];

type Page = import('@playwright/test').Page;

type App = ReturnType<typeof import('../pages').createPageTree>;

/** The picker with exactly one photo chosen. */
async function openWith(app: App, photo: string) {
  await app.picker.do.open();
  await app.picker.do.addPhotos([fixturePath(photo)]);
  await expect(app.picker.locators.thumbnails).toHaveCount(1);
}

/** Starts the single-photo mode and waits for its end: the result, or the error screen. Every engine runs the model on Wasm. */
async function startDetection(
  app: App,
  detail: 'fast' | 'thorough' = 'fast',
): Promise<void> {
  await app.picker.do.singlePhoto(detail);
  await expect(app.result.locators.canvas.or(app.pipelineError())).toBeVisible({
    timeout: SINGLE_TIMEOUT,
  });
}

/** Runs the detection on a photo with people, which must end on the result. */
async function findThePeople(
  app: App,
  detail: 'fast' | 'thorough' = 'fast',
): Promise<void> {
  await startDetection(app, detail);
  await expect(
    app.result.locators.canvas,
    'the people are found',
  ).toBeVisible();
}

function mlCachedUrls(page: Page) {
  return page.evaluate(async (prefix) => {
    const names = (await caches.keys()).filter((name) =>
      name.startsWith(prefix),
    );
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      urls.push(...(await cache.keys()).map((request) => request.url));
    }
    return urls;
  }, CACHE_PREFIX);
}

test.describe('one photo, no burst', () => {
  test('the landing names the mode, and one photo gets its output size but neither a reference nor the movers setting', async ({
    on,
    page,
  }) => {
    const app = on(page);
    await app.picker.do.open();
    await expect(app.picker.locators.headline).toContainText('one photo');
    await expect(app.picker.locators.buttons.singlePhoto).toHaveCount(0);
    await app.picker.do.addPhotos([fixturePath('single/person.png')]);
    await expect(app.picker.locators.buttons.singlePhoto).toBeVisible();
    await expect(app.picker.locators.referenceTile).toHaveCount(0);
    await expect(app.picker.locators.referenceBadges).toHaveCount(0);
    await expect(app.picker.locators.referenceHint).toHaveCount(0);
    await expect(app.picker.locators.quality).toBeVisible();
    await expect(app.picker.locators.movers).toHaveCount(0);

    // A second photo makes it a burst: the reference and the settings come back, the single-photo card goes.
    await app.picker.do.addPhotos([fixturePath('single/empty.png')]);
    await expect(app.picker.locators.referenceBadges).toHaveCount(1);
    await expect(app.picker.locators.referenceHint).toBeVisible();
    await expect(app.picker.locators.quality).toBeVisible();
    await expect(app.picker.locators.buttons.singlePhoto).toHaveCount(0);
    await app.picker.do.removePhoto(1);
    await expect(app.picker.locators.referenceBadges).toHaveCount(0);
    await expect(app.picker.locators.buttons.singlePhoto).toBeVisible();
  });

  test('a person becomes a ghost, the effect and its strength can be changed, and the original is one tap away', async ({
    on,
    page,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    await recordShares(page, 'fail');
    const app = on(page);
    await openWith(app, 'single/person.png');
    await expect(app.picker.locators.buttons.singlePhoto).toBeEnabled();
    // A burst needs two photos; the single-photo mode is what one photo gets instead, and a second photo brings the burst back.
    await expect(app.picker.locators.buttons.combine).toHaveCount(0);

    await app.result.do.watchCanvasArrival();
    await findThePeople(app, 'thorough');
    await expect(app.result.locators.canvas).toBeVisible();
    await expect(app.result.locators.stats).toHaveText('640 × 480 px');
    // The effect is drawn the moment the result screen opens, never an empty canvas first.
    expect(await app.result.do.drawnOnArrival()).toBe(1);

    const motion = await app.result.do.canvasDigest();
    await app.result.do.selectEffect('smoke');
    const smoke = await app.result.do.canvasDigest();
    expect(smoke).not.toBe(motion);
    await app.result.do.selectEffect('liquid');
    await expect(app.result.locators.angle).toHaveCount(0);
    // Unsure what a slider does, its info button says so beneath it.
    await expect(app.result.locators.strengthHelp).toBeHidden();
    await app.result.do.showStrengthHelp();
    await expect(app.result.locators.strengthHelp).toHaveText(
      'How far the effect reaches',
    );
    await app.result.do.setStrength(1);
    await app.result.do.selectEffect('smear');
    await expect(app.result.locators.angle).toBeVisible();
    // The smear runs along a direction of its own: turned a quarter, the streaks and so the picture change.
    const along = await app.result.do.canvasDigest();
    await app.result.do.setAngle(0.25);
    expect(await app.result.do.canvasDigest()).not.toBe(along);

    // A wider outline takes more of the edges with the people, so the picture changes; back at 0 it is the first one again.
    const narrow = await app.result.do.canvasDigest();
    await app.result.do.setGrow(1);
    expect(await app.result.do.canvasDigest()).not.toBe(narrow);
    await app.result.do.setGrow(0);
    expect(await app.result.do.canvasDigest()).toBe(narrow);

    // The people are the only thing that changed: the corner of the photo is the street, untouched.
    const effect = await app.result.do.canvasPixels();
    const beforeCompare = await app.result.do.canvasDigest();
    await app.result.do.toggleCompare();
    await expect
      .poll(() => app.result.do.canvasDigest(), { timeout: 15_000 })
      .not.toBe(beforeCompare);
    const original = await app.result.do.canvasPixels();
    expect(original.width).toBe(effect.width);
    const corner = (image: typeof original) =>
      Array.from(image.data.slice(0, 4 * 40));
    expect(corner(effect)).toEqual(corner(original));
    const changed = effect.data.some(
      (value, index) => value !== original.data[index],
    );
    expect(changed).toBe(true);

    await app.result.do.toggleCompare();
    const download = await app.result.do.download();
    expect(download.suggestedFilename()).toMatch(/\.jpe?g$/);

    // A share sheet that turns the image down leaves it saved instead, and says so.
    const saved = await app.result.do.shareSavingInstead();
    expect(saved.suggestedFilename()).toMatch(/\.jpe?g$/);
    expect(await shares(page)).toEqual([
      {
        title: 'Your ghosted photo',
        files: [{ name: saved.suggestedFilename(), type: 'image/jpeg' }],
      },
    ]);
    await expect(app.result.locators.status).toHaveText(
      'Sharing did not work, so the image was saved instead.',
    );

    await app.result.do.newPhotos();
    await expect(app.picker()).toBeVisible();
    await expect(app.picker.locators.thumbnails).toHaveCount(0);
  });

  test('a photo larger than the standard size comes out at its own size, on screen and in the export', async ({
    on,
    page,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const app = on(page);
    await openWith(app, 'single/person-large.png');
    // The device holds the original of a 1920 × 1440 photo, so that is where the card opens.
    await expect(app.picker.locators.quality).toHaveValue('original');
    await expect(app.picker.locators.resultSize).toHaveText(
      'Comes out up to 1,920 × 1,440 px',
    );
    await app.picker.do.selectQuality('standard');
    await expect(app.picker.locators.resultSize).toHaveText(
      'Comes out up to 1,600 × 1,200 px',
    );
    await app.picker.do.selectQuality('original');

    await findThePeople(app);
    await expect(app.result.locators.stats).toHaveText('1,920 × 1,440 px');

    // A change shows a smaller preview first; once it settles the canvas holds the full-size picture, pixel for pixel.
    await app.result.do.setStrength(0.3);
    const effect = await app.result.do.canvasPixels();
    expect([effect.width, effect.height]).toEqual([1920, 1440]);
    const beforeCompare = await app.result.do.canvasDigest();
    await app.result.do.toggleCompare();
    await expect
      .poll(() => app.result.do.canvasDigest(), { timeout: 15_000 })
      .not.toBe(beforeCompare);
    const original = await app.result.do.canvasPixels();
    // The street beside the person is the photo's own pixels: an enlarged preview would have softened its 3 px blocks.
    const street = (image: typeof original) =>
      Array.from(image.data.slice(0, 4 * 120));
    expect(street(effect)).toEqual(street(original));
    await app.result.do.toggleCompare();

    const download = await app.result.do.download();
    expect(jpegSize(readFileSync(await download.path()))).toEqual({
      width: 1920,
      height: 1440,
    });
  });

  test('a photo without people ends on the error screen, with the cause, and nothing is returned unchanged', async ({
    on,
    page,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const app = on(page);
    await openWith(app, 'single/empty.png');
    await startDetection(app);
    await expect(app.pipelineError()).toContainText(
      'No people were found in this photo',
    );
    await app.pipelineError.do.openDiagnostics();
    await expect(app.pipelineError.locators.diagnosticsText).toContainText(
      'Failure: no_people',
    );
    await expect(app.pipelineError.locators.diagnosticsText).not.toContainText(
      'empty.png',
    );
    await expect(app.result.locators.canvas).toHaveCount(0);

    await app.pipelineError.do.retry();
    await expect(app.picker()).toBeVisible();
  });

  test('the photo stays on the device: every request goes to the app itself, and none carries a body', async ({
    on,
    page,
    baseURL,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const requests: { url: string; method: string; body: string | null }[] = [];
    page.on('request', (request) =>
      requests.push({
        url: request.url(),
        method: request.method(),
        body: request.postData(),
      }),
    );
    const app = on(page);
    await openWith(app, 'single/person.png');
    await findThePeople(app);
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });

    const origin = new URL(baseURL ?? '').origin;
    const foreign = requests.filter(
      (request) =>
        !request.url.startsWith(origin) &&
        !request.url.startsWith('blob:') &&
        !request.url.startsWith('data:'),
    );
    expect(foreign, 'requests to another origin').toEqual([]);
    expect(
      requests.filter(
        (request) => request.method !== 'GET' || request.body !== null,
      ),
    ).toEqual([]);
    // The model and the runtime came from the app's own ml/ folder.
    for (const file of ML_FILES)
      expect(
        requests.some((request) => request.url.endsWith(`/ml/${file}`)),
        file,
      ).toBe(true);
  });

  test('works offline once the model has been loaded', async ({
    on,
    page,
    context,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 3);
    const app = on(page);
    await openWith(app, 'single/person.png');
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await findThePeople(app);
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
    await expect
      .poll(
        async () =>
          (await mlCachedUrls(page)).map((url) => url.split('/').pop()).sort(),
        { timeout: 15_000 },
      )
      .toEqual(ML_FILES);

    await context.setOffline(true);
    await page.reload();
    await expect(app.picker.locators.dropzone).toBeVisible();
    // The worker isolates this second page, so away from WebKit the model now also starts its threads from the cache.
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    await app.picker.do.addPhotos([fixturePath('single/person.png')]);
    await app.picker.do.singlePhoto();
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
    await context.setOffline(false);
  });
});

test.describe('one photo, accessibility', () => {
  test('the picker card, the result and the error screen have no serious or critical violations', async ({
    on,
    page,
  }, testInfo) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const app = on(page);
    await openWith(app, 'single/person.png');
    await expect(app.picker.locators.buttons.singlePhoto).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo);

    await findThePeople(app);
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
    await app.result.do.openControls();
    await expect(app.result.locators.effect).toBeVisible();
    await expectNoSeriousA11yViolations(page, testInfo);

    // Back to change the detail: the photo and the detail it ran with are still there.
    await app.result.do.changeSettings();
    await expect(app.picker.locators.thumbnails).toHaveCount(1);
    await expect(app.picker.locators.detail).toHaveValue('fast');
    await app.picker.do.clear();
    await app.picker.do.addPhotos([fixturePath('single/empty.png')]);
    await app.picker.do.singlePhoto();
    await expect(app.pipelineError()).toBeVisible({ timeout: SINGLE_TIMEOUT });
    await expectNoSeriousA11yViolations(page, testInfo);
  });
});

test.describe('one photo, in German', () => {
  test.use({ locale: 'de-DE' });

  test('the picker offers the mode in German', async ({ on, page }) => {
    const app = on(page);
    await openWith(app, 'single/person.png');
    await expect(app.picker.locators.headline).toContainText(
      'Geister aus einem Foto',
    );
    await expect(app.picker.locators.buttons.singlePhoto).toHaveText(
      'Menschen in Geister verwandeln',
    );
  });
});
