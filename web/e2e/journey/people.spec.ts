import { expect, test } from '../fixture';

import { expectNoSeriousA11yViolations } from '../axe';
import { fixturePath } from '../helpers';
import type { DecodedPng } from '../png';

test.use({ locale: 'en-GB' });
// Reduced motion: axe otherwise samples a fading screen mid-transition and reports blended colours as a contrast failure.
test.use({ reducedMotion: 'reduce' });

// The first run downloads about 83 MB from the local server and runs the model on one Wasm thread on a CI runner.
const SINGLE_TIMEOUT = 120_000;
// single/person.png, 640 × 480: the walker on the left stands about x 175–225, y 305–459; the other one is 200 px to the right.
const LEFT_WALKER = { x: 200 / 640, y: 400 / 480 };
const AROUND_LEFT_WALKER = { x: 140, y: 290, width: 120, height: 185 };

/** The RGBA bytes inside `window` of `image`, row by row. */
function windowBytes(
  image: DecodedPng,
  window: typeof AROUND_LEFT_WALKER,
): number[] {
  return Array.from({ length: window.height }, (_, row) => {
    const start = ((window.y + row) * image.width + window.x) * 4;
    return Array.from(image.data.subarray(start, start + window.width * 4));
  }).flat();
}

test.describe('one photo, correcting who the effect covers', () => {
  test('a person left out shows as photographed, pixel for pixel, comes back with Space on their button, and with everyone out the photo is untouched', async ({
    on,
    page,
  }, testInfo) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos([fixturePath('single/person.png')]);
    await app.picker.do.singlePhoto('fast');
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
    await expect(app.result.locators.canvas).toHaveAttribute(
      'aria-busy',
      'false',
    );

    // The photo as it was, from compare, beside the effect as it opens.
    const effect = await app.result.do.canvasPixels();
    const effectDigest = await app.result.do.canvasDigest();
    await app.result.do.toggleCompare();
    await expect
      .poll(() => app.result.do.canvasDigest(), { timeout: 15_000 })
      .not.toBe(effectDigest);
    const original = await app.result.do.canvasPixels();
    await app.result.do.toggleCompare();
    await expect
      .poll(() => app.result.do.canvasDigest(), { timeout: 15_000 })
      .toBe(effectDigest);
    expect(windowBytes(effect, AROUND_LEFT_WALKER)).not.toEqual(
      windowBytes(original, AROUND_LEFT_WALKER),
    );

    await app.people.do.show();
    const { persons } = app.people.locators;
    await expect(persons.first()).toHaveAccessibleName('Person 1, included');
    // A tap leaves a person out; a press held too long must not open the browser's menu over them instead.
    expect(await app.people.do.opensBrowserMenu()).toBe(false);
    // From the top: scrolled, the sticky header lies over the controls beneath it, which axe reports as too small a target.
    await app.result.do.scrollToTop();
    await expectNoSeriousA11yViolations(page, testInfo);

    // A tap on the walker leaves them out: exactly one person is, and where they walked is the photo again.
    await app.people.do.tapAt(LEFT_WALKER);
    const left = persons.filter({ hasText: 'left out' });
    await expect(left).toHaveCount(1);
    const without = await app.result.do.canvasPixels();
    expect(windowBytes(without, AROUND_LEFT_WALKER)).toEqual(
      windowBytes(original, AROUND_LEFT_WALKER),
    );

    // From the keyboard: their button, Space, and the effect is back as it opened.
    const names = await persons.allTextContents();
    const index = names.findIndex((name) => name.endsWith('left out'));
    await app.people.do.toggleByKeyboard(index);
    await expect(persons.nth(index)).toHaveAccessibleName(
      `Person ${index + 1}, included`,
    );
    await expect(persons.nth(index)).toBeFocused();
    expect(await app.result.do.canvasDigest()).toBe(effectDigest);

    // Everyone left out, one button after the other: nothing is left for the effect, and the picture is the photo as taken.
    const count = await persons.count();
    for (const person of Array.from({ length: count }, (_, at) => at))
      await app.people.do.toggleByKeyboard(person);
    await expect(persons.filter({ hasText: 'left out' })).toHaveCount(count);
    expect(await app.result.do.canvasPixels()).toEqual(original);

    // Hidden again, the detection no longer lies over the picture.
    await app.people.do.hide();
    await expect(app.people.locators.surface).toHaveCount(0);
  });

  test('the brush adds what the model missed, takes away what it found, and Undo takes each back, without the model running again', async ({
    on,
    page,
  }) => {
    test.setTimeout(SINGLE_TIMEOUT * 2);
    const requests: string[] = [];
    const app = on(page);
    await app.picker.do.open();
    await app.picker.do.addPhotos([fixturePath('single/person.png')]);
    await app.picker.do.singlePhoto('fast');
    await expect(app.result.locators.canvas).toBeVisible({
      timeout: SINGLE_TIMEOUT,
    });
    page.on('request', (request) => requests.push(request.url()));
    const opening = await app.result.do.canvasDigest();

    await app.paint.do.start();
    expect(await app.paint.do.opensBrowserMenu()).toBe(false);
    await app.paint.do.selectBrush('keep');
    // Across the empty street at the top, where nobody was found.
    await app.paint.do.stroke({ x: 0.1, y: 0.15 }, { x: 0.6, y: 0.15 });
    expect(await app.result.do.canvasDigest()).not.toBe(opening);
    await app.paint.do.undo();
    expect(await app.result.do.canvasDigest()).toBe(opening);

    // The other brush takes away what the model found: down the left walker with the large brush, and Undo again.
    await app.paint.do.selectBrush('empty');
    await app.paint.do.selectBrushSize('large');
    await app.paint.do.stroke(
      { x: LEFT_WALKER.x, y: 0.65 },
      { x: LEFT_WALKER.x, y: 0.95 },
    );
    expect(await app.result.do.canvasDigest()).not.toBe(opening);
    await app.paint.do.undo();
    expect(await app.result.do.canvasDigest()).toBe(opening);
    expect(requests.filter((url) => url.includes('/ml/'))).toEqual([]);
  });
});
