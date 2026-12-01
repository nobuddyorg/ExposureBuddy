import { expect, test } from '../fixture';

import { fixturePath, listBurst } from '../helpers';

test.use({ locale: 'en-GB' });

const PIPELINE_TIMEOUT = 120_000;

test.describe('the output size', () => {
  test('the original size says what it comes out at and combines at the photos’ own size', async ({
    on,
    page,
  }) => {
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-street').slice(0, 4));
    await app.picker.do.selectQuality('original');
    await expect(app.picker.locators.resultSize).toHaveText(
      'Comes out up to 640 × 480 px',
    );
    await app.result.do.watchCanvasArrival();
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    // The result screen opens on a finished picture, never on an empty canvas that a slow first render fills later.
    expect(await app.result.do.drawnOnArrival()).toBe(1);
    // The crop to what every photo covers can only take a little off the photos' own size.
    const stats = (await app.result.locators.stats.textContent()) ?? '';
    const [, width, height] = /(\d+)\s*×\s*(\d+)/.exec(stats) ?? [];
    expect(Number(width)).toBeGreaterThan(560);
    expect(Number(width)).toBeLessThanOrEqual(640);
    expect(Number(height)).toBeLessThanOrEqual(480);
  });

  test('opens on the largest size the device holds in one pass, and the size last chosen is remembered on the device', async ({
    on,
    page,
  }) => {
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-street').slice(0, 4));
    // Four 640 × 480 photos fit whole on any device: the default is the photos' own size.
    await expect(app.picker.locators.quality).toHaveValue('original');
    await expect(app.picker.locators.resultSize).toHaveText(
      'Comes out up to 640 × 480 px',
    );
    await app.picker.do.selectQuality('low');

    // A new visit: the photos are gone, the choice is not.
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst('burst-street').slice(0, 4));
    await expect(app.picker.locators.quality).toHaveValue('low');
    // One photo shares the choice.
    await app.picker.do.clear();
    await app.picker.do.addPhotos([fixturePath('single/person-large.png')]);
    await expect(app.picker.locators.quality).toHaveValue('low');
    await expect(app.picker.locators.resultSize).toHaveText(
      'Comes out up to 1,024 × 768 px',
    );
  });
});
