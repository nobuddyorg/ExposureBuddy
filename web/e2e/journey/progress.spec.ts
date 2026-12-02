import { expect, test } from '../fixture';

import { fixturePath } from '../helpers';

test.use({ locale: 'en-GB' });

// The model (about 83 MB from the local server), then every section of the photo through it on one Wasm thread.
const SINGLE_TIMEOUT = 120_000;
const ESTIMATE = /^About (\d+) (s|min) left for this step$/;

/** The estimate in seconds, or none while there is no estimate on screen. */
function secondsIn(text: string | undefined): number | undefined {
  const match = ESTIMATE.exec(text ?? '');
  if (!match) return undefined;
  return Number(match[1]) * (match[2] === 'min' ? 60 : 1);
}

test.describe('the slow steps say how far and how long', () => {
  test('one photo: the photo is shown, the sections searched count up, and the time left never goes up', async ({
    on,
    page,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos([fixturePath('single/person.png')]);
    await app.picker.do.singlePhoto('thorough');

    await expect(app.progress.locators.photo).toBeVisible();
    await expect(app.progress.locators.photo).toHaveAccessibleName(
      'The photo being worked on',
    );
    const detecting = app.progress.locators.stage.filter({
      hasText: 'Finding people',
    });
    await expect(detecting).toBeVisible({ timeout: SINGLE_TIMEOUT });

    await expect(app.progress.locators.count).toHaveText(
      /^\d+ of \d+ sections$/,
    );
    const first = await app.progress.do.readCount();
    expect(first?.total).toBeGreaterThan(1);
    await expect
      .poll(async () => (await app.progress.do.readCount())?.done ?? -1, {
        timeout: SINGLE_TIMEOUT,
      })
      .toBeGreaterThan(first?.done ?? Infinity);

    await expect(app.progress.locators.timeLeft).toHaveText(ESTIMATE, {
      timeout: SINGLE_TIMEOUT,
    });
    const estimate = secondsIn(await app.progress.do.readTimeLeft());
    expect(estimate).toBeGreaterThan(0);
    // Five sections give two estimates, rounded up to 5 s, so a runner's pace decides whether the second is lower; it must never be higher.
    const seen = [estimate ?? 0];
    await expect
      .poll(
        async () => {
          const seconds = secondsIn(await app.progress.do.readTimeLeft());
          if (seconds !== undefined) seen.push(seconds);
          return seconds;
        },
        { timeout: SINGLE_TIMEOUT },
      )
      .toBeUndefined();
    expect(seen).toEqual([...seen].sort((a, b) => b - a));

    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
  });
});
