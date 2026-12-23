import { expect, test } from '../fixture';

import { expectNoSeriousA11yViolations } from '../axe';
import {
  collectPageProblems,
  expectNoPageProblems,
  listBurst,
} from '../helpers';

test.use({ locale: 'en-GB' });
// Reduced motion: axe otherwise samples a fading screen mid-transition and reports blended colours as a contrast failure.
test.use({ reducedMotion: 'reduce' });
// Narrower than the 640 px street burst, so the full-screen view opens below 100 % and has room to zoom.
test.use({ viewport: { width: 480, height: 720 } });

// Twelve 640 px frames through ORB, RANSAC and the stack, on a CI runner's worker pool.
const PIPELINE_TIMEOUT = 120_000;

test.describe('the full-screen view', () => {
  test('opens, zooms, moves and closes by keyboard, by pointer and by two fingers', async ({
    on,
    page,
  }, testInfo) => {
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    const problems = collectPageProblems(page);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-street'));
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    const composite = await app.result.do.canvasDigest();

    await app.result.do.openFullScreenByKeyboard();
    await expect(app.viewer()).toBeVisible();
    await expect(app.viewer.locators.canvas).toBeVisible();
    // Focus moved into the view, so the keys below act on it and nothing behind it.
    await expect(app.viewer.locators.buttons.zoomOut).toBeFocused();
    // Help stays shut meanwhile: a dialog over this one would free the page behind both.
    await app.help.do.openByKeyboard();
    await expect(app.help()).toHaveCount(0);
    const fitted = await app.viewer.do.zoomPercent();
    expect(fitted).toBeLessThan(100);
    const fittedBox = await app.viewer.do.canvasBox();

    await app.viewer.do.zoomInByKeyboard();
    await expect
      .poll(() => app.viewer.do.zoomPercent())
      .toBeGreaterThan(fitted);
    // Polled: under reduced motion every property still transitions for 0.01 ms, finished on the next frame.
    await expect
      .poll(async () => (await app.viewer.do.canvasBox()).width)
      .toBeGreaterThan(fittedBox.width);
    const zoomedBox = await app.viewer.do.canvasBox();

    await app.viewer.do.panRightByKeyboard();
    await expect
      .poll(async () => (await app.viewer.do.canvasBox()).x)
      .toBeLessThan(zoomedBox.x);

    await expectNoSeriousA11yViolations(page, testInfo);

    await app.viewer.do.fitByKeyboard();
    await expect.poll(() => app.viewer.do.zoomPercent()).toBe(fitted);
    await app.viewer.do.closeByKeyboard();
    await expect(app.viewer()).toBeHidden();
    await expect(app.result.locators.buttons.fullScreen).toBeFocused();

    // A tap on the picture opens it too; the wheel zooms, compare works there, and the close button leaves.
    await app.result.do.openFullScreen();
    await expect(app.viewer()).toBeVisible();
    await app.viewer.do.wheelZoomIn();
    await expect
      .poll(() => app.viewer.do.zoomPercent())
      .toBeGreaterThan(fitted);

    // The toolbar's buttons step out and fit again; two fingers spread zoom in, and one drags the picture along.
    const wheeled = await app.viewer.do.zoomPercent();
    await app.viewer.do.zoomOut();
    await expect.poll(() => app.viewer.do.zoomPercent()).toBeLessThan(wheeled);
    await app.viewer.do.fit();
    await expect.poll(() => app.viewer.do.zoomPercent()).toBe(fitted);
    await app.viewer.do.pinchOut();
    await expect
      .poll(() => app.viewer.do.zoomPercent())
      .toBeGreaterThan(fitted);
    await expect
      .poll(async () => (await app.viewer.do.canvasBox()).width)
      .toBeGreaterThan(fittedBox.width);
    const pinchedBox = await app.viewer.do.canvasBox();
    await app.viewer.do.drag(-80);
    await expect
      .poll(async () => (await app.viewer.do.canvasBox()).x)
      .toBeLessThan(pinchedBox.x);
    await app.viewer.do.fit();
    await expect.poll(() => app.viewer.do.zoomPercent()).toBe(fitted);
    await app.viewer.do.zoomIn();
    await expect
      .poll(() => app.viewer.do.zoomPercent())
      .toBeGreaterThan(fitted);
    await app.viewer.do.toggleCompare();
    await expect(app.viewer.locators.canvas).toHaveAccessibleName(
      'One of the original photos',
    );
    await app.viewer.do.toggleCompare();
    await app.viewer.do.close();
    await expect(app.viewer()).toBeHidden();
    // The result screen behind it shows the long exposure as before.
    await expect.poll(() => app.result.do.canvasDigest()).toBe(composite);

    expectNoPageProblems(problems);
  });
});
