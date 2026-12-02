import { expect, type Locator } from '@playwright/test';

/** A cheap fingerprint of the whole canvas, for "did it change" without shipping the pixels out. */
export function canvasDigest(canvas: Locator): Promise<number> {
  return canvas.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext('2d');
    if (!context) throw new Error('result canvas has no 2d context');
    const { width, height } = element as HTMLCanvasElement;
    const { data } = context.getImageData(0, 0, width, height);
    let hash = 2166136261;
    for (let index = 0; index < data.length; index += 1)
      hash = Math.imul(hash ^ data[index], 16777619);
    return hash >>> 0;
  });
}

/** Runs `change`, which must redraw the picture in the worker: waits for it to change, for the full size, then to hold still. */
export async function redrawnAfter(
  canvas: Locator,
  change: () => Promise<void>,
): Promise<void> {
  const before = await canvasDigest(canvas);
  await change();
  await expect
    .poll(() => canvasDigest(canvas), { timeout: 15_000 })
    .not.toBe(before);
  await expect(canvas).toHaveAttribute('aria-busy', 'false', {
    timeout: 60_000,
  });
  await expect
    .poll(
      async () => (await canvasDigest(canvas)) === (await canvasDigest(canvas)),
    )
    .toBe(true);
}
