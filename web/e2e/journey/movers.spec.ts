import { expect, test } from '../fixture';

import { listBurst } from '../helpers';

test.use({ locale: 'en-GB' });

const BURST = 'burst-street';
const FRAME_COUNT = 12;
// Twelve frames, then the model (about 17 MB from the local server) and every frame through it in headless software GL.
const MOVERS_TIMEOUT = 240_000;

type App = ReturnType<typeof import('../pages').createPageTree>;

/** The search for movers counts the photos it searched, the reference with them, and the count goes up; a browser that cannot look says so instead. */
async function expectTheSearchCounted(app: App) {
  const searching = app.progress.locators.stage.filter({
    hasText: 'Finding people and vehicles',
  });
  await expect(searching.or(app.pipelineError())).toBeVisible({
    timeout: MOVERS_TIMEOUT,
  });
  if (!(await searching.isVisible())) return;
  // WebKit shows the step for a moment and then fails on WebGL in a worker; that ending is checked by the caller.
  const counted = app.progress.locators.count.filter({
    hasText: /^\d+ of \d+ photos$/,
  });
  await expect(counted.or(app.pipelineError())).toBeVisible({
    timeout: MOVERS_TIMEOUT,
  });
  if (await app.pipelineError().isVisible()) return;
  const first = await app.progress.do.readCount();
  expect(first?.total).toBeGreaterThan(1);
  expect(first?.total).toBeLessThanOrEqual(FRAME_COUNT);
  await expect
    .poll(
      async () =>
        (await app.pipelineError().isVisible())
          ? Infinity
          : ((await app.progress.do.readCount())?.done ?? -1),
      { timeout: MOVERS_TIMEOUT },
    )
    .toBeGreaterThan(first?.done ?? Infinity);
}

test.describe('what moves between the shots', () => {
  for (const mode of ['classic', 'blur'] as const) {
    test(`is off at first, and a burst run with the ${mode} look still ends in a result or says clearly that the browser cannot look`, async ({
      on,
      page,
    }) => {
      test.setTimeout(MOVERS_TIMEOUT * 2);
      const app = on(page);
      await app.picker.do.open();
      await app.picker.do.addPhotos(listBurst(BURST));
      await expect(app.picker.locators.thumbnails).toHaveCount(FRAME_COUNT);
      await expect(app.picker.locators.movers).toHaveValue('classic');

      await app.picker.do.selectQuality('low');
      await app.picker.do.selectMovers(mode);
      await app.picker.do.combine();
      await expect(app.progress()).toBeVisible();
      await expect(app.progress.locators.photo).toBeVisible();

      // Classic leaves the movers alone; blur searches every photo for them, and says how far it is.
      if (mode === 'blur') await expectTheSearchCounted(app);

      await expect(app.result().or(app.pipelineError())).toBeVisible({
        timeout: MOVERS_TIMEOUT,
      });
      if (await app.pipelineError().isVisible()) {
        // WebKit has no WebGL in a worker: the error names the cause and no run is half-finished.
        await expect(app.pipelineError()).toContainText(
          'WebGL inside a Web Worker',
        );
        return;
      }
      await expect(app.result.locators.stats).toContainText(
        String(FRAME_COUNT),
      );
      await expect(app.result.locators.canvas).toBeVisible();
      // A trail result speaks of people and trail length; blur has no place in it, and a plain clean-up keeps the usual sliders.
      const trailed = mode === 'blur';
      await expect(app.result.locators.sliders.trail).toHaveCount(
        trailed ? 1 : 0,
      );
      await expect(app.result.locators.sliders.blur).toHaveCount(
        trailed ? 0 : 1,
      );
    });
  }
});
