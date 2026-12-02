import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { rectMask, solidImage } from '../effects/effects.test-support';
import type { GrayImage, RgbaImage } from '../types';
import type { FillRequest, FillWorkerResponse } from './fillProtocol';
import {
  createFillService,
  FEATHER_PIXELS,
  learnedFill,
  type InpaintModel,
} from './fillService';

const SIDE = 8;

/** A model that paints every sample `color` and records what it was given. */
function paintingModel(color: readonly number[] = [10, 200, 30]) {
  const inputs: { image: Float32Array; mask: Float32Array }[] = [];
  const run = vi.fn(async (image: Float32Array, mask: Float32Array) => {
    inputs.push({ image: image.slice(), mask: mask.slice() });
    const plane = SIDE * SIDE;
    const output = new Float32Array(3 * plane);
    color.forEach((value, channel) =>
      output.fill(value, channel * plane, (channel + 1) * plane),
    );
    return output;
  });
  const release = vi.fn(async () => {});
  const model: InpaintModel = { side: SIDE, run, release };
  return { model, inputs, run, release };
}

const at = (image: RgbaImage, x: number, y: number) =>
  Array.from(
    image.data.subarray(
      (y * image.width + x) * 4,
      (y * image.width + x) * 4 + 3,
    ),
  );

describe('learnedFill', () => {
  it('paints the hole with the model, its middle wholly and its edge mixed with the colour there; nothing else', async () => {
    const image = solidImage(8, 8, [100, 100, 100]);
    const holes = rectMask(8, 8, { x: 0, y: 0, width: 8, height: 8 });
    holes.data[0] = 0;
    const { model } = paintingModel();
    await learnedFill(model, { image, holes }, () => {});
    expect(at(image, 0, 0)).toEqual([100, 100, 100]);
    expect(at(image, 7, 7)).toEqual([10, 200, 30]);
    // One step from the pixel off the hole a quarter of the model, three steps three quarters (8-bit rounding halves to even).
    expect(at(image, 1, 1)).toEqual([78, 125, 82]);
    expect(at(image, FEATHER_PIXELS, 0)).toEqual([32, 175, 48]);
  });

  it('runs one pass a tile, in reading order, each seeing what the passes before it filled', async () => {
    // 40 wide at a model side of 8: cells of 6, so the holes at x 2 and x 9 fall in two tiles.
    const image = solidImage(40, 4, [100, 100, 100]);
    const holes = rectMask(40, 4, { x: 2, y: 0, width: 8, height: 4 });
    const { model, inputs } = paintingModel([0, 0, 0]);
    const passes: [number, number][] = [];
    await learnedFill(model, { image, holes }, (done, total) =>
      passes.push([done, total]),
    );
    expect(passes).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
    // The second crop starts at x 4, a pixel the first pass filled three quarters black: no longer hole.
    expect(inputs[0].mask[3]).toBe(1);
    expect(inputs[1].mask[0]).toBe(0);
    expect(inputs[1].image[0]).toBeCloseTo(25 / 255, 6);
    expect(inputs[1].mask[SIDE - 1]).toBe(0);
    expect(inputs[1].mask[4]).toBe(1);
  });

  it('runs no pass and changes nothing without a hole', async () => {
    const image = solidImage(8, 8, [1, 2, 3]);
    const before = image.data.slice();
    const { model, run } = paintingModel();
    const passes: [number, number][] = [];
    await learnedFill(
      model,
      { image, holes: rectMask(8, 8, { x: 0, y: 0, width: 0, height: 0 }) },
      (done, total) => passes.push([done, total]),
    );
    expect(run).not.toHaveBeenCalled();
    expect(image.data).toEqual(before);
    expect(passes).toEqual([[0, 0]]);
  });

  it('changes no pixel off the hole, and leaves the hole mask as it was', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 100, maxLength: 100 }),
        async (cells) => {
          const holes: GrayImage = {
            width: 10,
            height: 10,
            data: cells.slice(),
          };
          const image = solidImage(10, 10, [40, 50, 60]);
          await learnedFill(paintingModel().model, { image, holes }, () => {});
          expect(holes.data).toEqual(cells);
          cells.forEach((cell, pixel) => {
            if (cell < 128)
              expect(
                Array.from(image.data.subarray(pixel * 4, pixel * 4 + 3)),
              ).toEqual([40, 50, 60]);
          });
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('createFillService', () => {
  const request = (): FillRequest => ({
    type: 'fill',
    id: 7,
    image: solidImage(8, 8, [100, 100, 100]),
    holes: rectMask(8, 8, { x: 2, y: 2, width: 4, height: 4 }),
    assetBase: 'https://example.test/ml',
  });

  it('opens the model from the folder asked for, reports its download and the passes, and answers with the filled picture and the holes', async () => {
    const { model, release } = paintingModel();
    const open = vi.fn(
      async (
        _base: string,
        onProgress: (loaded: number, total: number) => void,
      ) => {
        onProgress(5, 10);
        return model;
      },
    );
    const posted: FillWorkerResponse[] = [];
    const serve = createFillService(open, (message) => posted.push(message));
    const asked = request();
    const { response, transfer } = await serve(asked);
    expect(open).toHaveBeenCalledWith(
      'https://example.test/ml',
      expect.any(Function),
    );
    expect(posted).toEqual([
      { type: 'fill-progress', id: 7, phase: 'model', done: 5, total: 10 },
      { type: 'fill-progress', id: 7, phase: 'fill', done: 0, total: 1 },
      { type: 'fill-progress', id: 7, phase: 'fill', done: 1, total: 1 },
    ]);
    expect(response).toEqual({
      type: 'filled',
      id: 7,
      image: asked.image,
      holes: asked.holes,
    });
    // Two steps into the hole: half the model, half what was there.
    expect(at(asked.image, 4, 4)).toEqual([55, 150, 65]);
    expect(transfer).toEqual([
      asked.image.data.buffer,
      asked.holes.data.buffer,
    ]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('frees the model when a pass fails, and fails the request with its cause', async () => {
    const { model, run, release } = paintingModel();
    run.mockRejectedValueOnce(new Error('out of memory'));
    const serve = createFillService(
      async () => model,
      () => {},
    );
    await expect(serve(request())).rejects.toThrow('out of memory');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('refuses a request it does not know, before opening anything', async () => {
    const open = vi.fn();
    const serve = createFillService(open, () => {});
    await expect(
      serve({ type: 'render', id: 1 } as unknown as FillRequest),
    ).rejects.toThrow(
      'The fill service got a request it does not know: render.',
    );
    expect(open).not.toHaveBeenCalled();
  });
});
