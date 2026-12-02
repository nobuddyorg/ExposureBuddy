import { expect, test } from '../fixture';

import { expectNoSeriousA11yViolations } from '../axe';
import {
  comparisonWindow,
  locateCrop,
  meanAbsoluteDifference,
  readBurstMeta,
  readFixturePng,
  renderThroughTransform,
} from '../burst';
import {
  collectPageProblems,
  expectNoPageProblems,
  listBurst,
} from '../helpers';
import type { DecodedPng } from '../png';

test.use({ locale: 'en-GB' });
// Reduced motion: axe otherwise samples a fading screen mid-transition and reports blended colours as a contrast failure.
test.use({ reducedMotion: 'reduce' });

const BURST = 'burst-street';
// Twelve 640 px frames through ORB, RANSAC and the stack, on a CI runner's worker pool.
const PIPELINE_TIMEOUT = 120_000;
// Mean absolute RGB difference, 0–255, between the road band with the empty scene painted in and the person-free scene.
const MAX_STILL_DIFFERENCE = 12;
// The rows above this share of the picture lie far from a stroke along the road, beyond the brush and its feathered edge.
const AWAY_SHARE = 0.4;

/** The RGBA bytes of rows `[0, rows)`. */
function topRows(image: DecodedPng, rows: number): number[] {
  return Array.from(image.data.subarray(0, rows * image.width * 4));
}

/** The RGBA bytes inside `window` of `image`, row by row. */
function windowBytes(
  image: DecodedPng,
  origin: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
): number[] {
  return Array.from({ length: size.height }, (_, row) => {
    const start = ((origin.y + row) * image.width + origin.x) * 4;
    return Array.from(image.data.subarray(start, start + size.width * 4));
  }).flat();
}

/** Whether two pictures are the same to the byte. */
function sameBytes(first: DecodedPng, second: DecodedPng): boolean {
  return (
    first.data.length === second.data.length &&
    first.data.every((value, index) => value === second.data[index])
  );
}

test.describe('painting where the ghosts stay', () => {
  test('paints the walker away on the road and leaves the rest of the picture as it was', async ({
    on,
    page,
  }, testInfo) => {
    test.setTimeout(PIPELINE_TIMEOUT * 2);
    const problems = collectPageProblems(page);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos(listBurst(BURST));
    await app.picker.do.selectQuality('low');
    await app.picker.do.combine();
    await expect(app.result()).toBeVisible({ timeout: PIPELINE_TIMEOUT });
    await expect(app.result.locators.canvas).toHaveAttribute(
      'aria-busy',
      'false',
    );

    // Where the walker crossed: the road band, found in the picture as combine.spec.ts finds it.
    const meta = readBurstMeta(BURST);
    const reference = meta.frames[meta.referenceIndex];
    const scene = renderThroughTransform(
      readFixturePng(`${BURST}/background.png`),
      reference.transform,
      reference.gain,
    );
    const ghosted = await app.result.do.canvasPixels();
    const band = comparisonWindow(meta, locateCrop(ghosted, scene), ghosted);
    expect(band.size.width, 'road band inside the crop').toBeGreaterThan(100);
    const toScene = (image: DecodedPng) =>
      meanAbsoluteDifference(
        image,
        band.cropWindow,
        scene,
        band.frameWindow,
        band.size,
      );

    // The picture stays a viewer until paint mode is on: no surface takes the finger before.
    await expect(app.paint.locators.surface).toHaveCount(0);
    await app.paint.do.start();
    await expect(app.paint.locators.brush.empty).toBeChecked();
    await app.paint.do.selectBrushSize('large');
    // From the top: scrolled, the sticky header lies over the controls beneath it, which axe reports as too small a target.
    await app.result.do.scrollToTop();
    await expectNoSeriousA11yViolations(page, testInfo);

    const middle = (band.cropWindow.y + band.size.height / 2) / ghosted.height;
    await app.paint.do.stroke(
      { x: band.cropWindow.x / ghosted.width, y: middle },
      { x: (band.cropWindow.x + band.size.width) / ghosted.width, y: middle },
    );
    const painted = await app.result.do.canvasPixels();
    expect(toScene(painted), 'road band vs the scene, painted').toBeLessThan(
      toScene(ghosted),
    );
    expect(toScene(painted), 'road band vs the scene, painted').toBeLessThan(
      MAX_STILL_DIFFERENCE,
    );
    const away = Math.floor(ghosted.height * AWAY_SHARE);
    expect(topRows(painted, away), 'far from the stroke').toEqual(
      topRows(ghosted, away),
    );

    await app.paint.do.undo();
    expect(sameBytes(await app.result.do.canvasPixels(), ghosted)).toBe(true);

    // The keyboard's way: under the stroke the empty scene everywhere is what the brush painted, to the byte.
    await app.paint.do.stop();
    await app.paint.do.applyPresetByKeyboard('nowhere');
    const empty = await app.result.do.canvasPixels();
    expect(windowBytes(empty, band.cropWindow, band.size)).toEqual(
      windowBytes(painted, band.cropWindow, band.size),
    );
    await app.paint.do.applyPresetByKeyboard('everywhere');
    expect(sameBytes(await app.result.do.canvasPixels(), ghosted)).toBe(true);
    expectNoPageProblems(problems);
  });
});
