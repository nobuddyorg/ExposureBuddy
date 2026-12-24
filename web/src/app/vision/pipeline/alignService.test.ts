import { describe, expect, it } from 'vitest';

import { NO_LEARNING, gridLearning } from './learnedSteps.test-support';
import { rowOf } from '../image/banded';
import { shiftGray, texturedScene } from '../features/synthetic.test-support';
import type { AlignWorkerResponse, Decoders } from './protocol';
import { flatMesh } from '../warp/mesh';
import { SOFT_KERNEL } from '../warp/warp';
import { createAlignService } from './alignService';
import type { Size } from '../types';
import { toRgba } from './images.test-support';

const SCENE: Size = { width: 200, height: 150 };
const SHIFT = { x: 6, y: -4 };

class Unreadable extends Error {}

/** Decoders that answer from the blob's text: 'scene', 'shifted', 'noise' or 'bad'. */
const decoders: Decoders = {
  decodeReference: async (file) => {
    if ((await file.text()) === 'bad') throw new Unreadable('nope');
    const image = toRgba(texturedScene(SCENE.width, SCENE.height, 1));
    return { image, source: SCENE, alignWorkers: 2, stripRows: 64, passes: 3 };
  },
  decodeAt: async (file) => {
    const verdict = await file.text();
    if (verdict === 'bad') throw new Unreadable('nope');
    if (verdict === 'crash') throw new Error('disk on fire');
    const scene = texturedScene(
      SCENE.width,
      SCENE.height,
      verdict === 'noise' ? 99 : 1,
    );
    return toRgba(
      verdict === 'shifted' ? shiftGray(scene, SHIFT.x, SHIFT.y) : scene,
    );
  },
};

const blob = (text: string) => new Blob([text]);
const isUnreadable = (error: unknown) => error instanceof Unreadable;
const sizing = {
  frameCount: 3,
  budgetBytes: 256 * 1024 * 1024,
  maxLongEdge: 1024,
  requestedWorkers: 3,
};

async function primed() {
  const serve = createAlignService(decoders, isUnreadable, NO_LEARNING);
  const decoded = await serve({
    type: 'decode-reference',
    id: 1,
    file: blob('scene'),
    sizing,
  });
  const response = decoded.response as Extract<
    AlignWorkerResponse,
    { type: 'reference-decoded' }
  >;
  const acknowledged = await serve({
    type: 'set-reference',
    id: 2,
    features: response.features,
    squares: response.squares,
    smoothingRadius: response.smoothingRadius,
  });
  expect(acknowledged).toEqual({
    response: { type: 'reference-set', id: 2 },
    transfer: [],
  });
  return { serve, reference: response };
}

describe('createAlignService', () => {
  it('decodes the reference, describes it, and moves its pixels', async () => {
    const serve = createAlignService(decoders, isUnreadable, NO_LEARNING);
    const { response, transfer } = await serve({
      type: 'decode-reference',
      id: 1,
      file: blob('scene'),
      sizing,
    });
    expect(response).toMatchObject({
      type: 'reference-decoded',
      id: 1,
      source: SCENE,
      alignWorkers: 2,
      stripRows: 64,
      passes: 3,
    });
    const decoded = response as Extract<
      AlignWorkerResponse,
      { type: 'reference-decoded' }
    >;
    expect(decoded.features.keypoints.length).toBeGreaterThan(50);
    expect(decoded.sharpness).toBeGreaterThan(0);
    expect(decoded.squares.places.length).toBeGreaterThan(0);
    expect(decoded.smoothingRadius).toBe(0);
    expect(transfer).toEqual([decoded.image.data.buffer]);
  });

  it('lets a decode error that is not an unreadable file through', async () => {
    const serve = createAlignService(
      {
        ...decoders,
        decodeReference: () => Promise.reject(new Error('disk on fire')),
      },
      isUnreadable,
      NO_LEARNING,
    );
    await expect(
      serve({ type: 'decode-reference', id: 1, file: blob('scene'), sizing }),
    ).rejects.toThrow('disk on fire');
  });

  it('reports an unreadable reference instead of failing', async () => {
    const serve = createAlignService(decoders, isUnreadable, NO_LEARNING);
    await expect(
      serve({ type: 'decode-reference', id: 1, file: blob('bad'), sizing }),
    ).resolves.toEqual({
      response: { type: 'unreadable', id: 1 },
      transfer: [],
    });
  });

  it('rejects a request meant for another worker, naming it', async () => {
    const serve = createAlignService(decoders, isUnreadable, NO_LEARNING);
    await expect(serve({ type: 'add-frame', id: 9 } as never)).rejects.toThrow(
      'The align service got a request it does not know: add-frame.',
    );
  });

  it('refuses to align before the reference is set', async () => {
    const serve = createAlignService(decoders, isUnreadable, NO_LEARNING);
    await expect(
      serve({ type: 'align', id: 3, file: blob('shifted'), target: SCENE }),
    ).rejects.toThrow(/set-reference/);
  });

  it('aligns a shifted copy of the scene back onto the reference', async () => {
    const { serve, reference } = await primed();
    const { response, transfer } = await serve({
      type: 'align',
      id: 3,
      file: blob('shifted'),
      target: SCENE,
    });
    expect(response).toMatchObject({ type: 'aligned', id: 3 });
    const aligned = response as Extract<
      AlignWorkerResponse,
      { type: 'aligned' }
    >;
    expect(aligned.inliers).toBeGreaterThan(20);
    // A shifted copy is about as crisp as the reference it came from.
    expect(aligned.sharpness).toBeGreaterThan(reference.sharpness * 0.8);
    expect(aligned.sharpness).toBeLessThan(reference.sharpness * 1.25);
    // The reference's squares are found again, and what the homography left is measured on them.
    expect(aligned.agreement).toBeGreaterThan(0.8);
    expect(aligned.mesh).toMatchObject({
      columns: reference.squares.columns,
      rows: reference.squares.rows,
    });
    const { image, spans } = aligned.frame;
    expect(transfer).toEqual([
      ...image.bands.map((band) => band.buffer),
      spans.start.buffer,
      spans.end.buffer,
    ]);

    // Where the warped frame has data it must show the reference's pixels again.
    let difference = 0;
    let count = 0;
    for (let y = 0; y < image.height; y += 1) {
      const row = rowOf(image, y);
      for (let x = spans.start[y]; x < spans.end[y]; x += 1) {
        difference += Math.abs(
          row[x * 3] - reference.image.data[(y * image.width + x) * 4],
        );
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(image.width * image.height * 0.8);
    expect(difference / count).toBeLessThan(6);
  });

  it('skips an unrelated frame and reports its counts', async () => {
    const { serve } = await primed();
    const { response, transfer } = await serve({
      type: 'align',
      id: 4,
      file: blob('noise'),
      target: SCENE,
    });
    expect(response).toMatchObject({ type: 'skipped', id: 4 });
    expect(transfer).toEqual([]);
  });

  it('reports an unreadable frame and lets any other decode error through', async () => {
    const { serve } = await primed();
    await expect(
      serve({ type: 'align', id: 5, file: blob('bad'), target: SCENE }),
    ).resolves.toEqual({
      response: { type: 'unreadable', id: 5 },
      transfer: [],
    });
    await expect(
      serve({ type: 'align', id: 6, file: blob('crash'), target: SCENE }),
    ).rejects.toThrow('disk on fire');
  });

  it('warps just the rows of a strip again with the transform the frame aligned with', async () => {
    const { serve } = await primed();
    const aligned = (
      await serve({
        type: 'align',
        id: 7,
        file: blob('shifted'),
        target: SCENE,
      })
    ).response as Extract<AlignWorkerResponse, { type: 'aligned' }>;
    const rows = { start: 64, end: 128 };
    const { response, transfer } = await serve({
      type: 'warp-rows',
      id: 8,
      file: blob('shifted'),
      target: SCENE,
      homography: aligned.homography,
      mesh: aligned.mesh,
      kernel: aligned.kernel,
      rows,
    });
    expect(response).toMatchObject({ type: 'warped-rows', id: 8 });
    const { frame } = response as Extract<
      AlignWorkerResponse,
      { type: 'warped-rows' }
    >;
    expect(frame.image.bands.map((band) => band.length > 0)).toEqual([
      false,
      true,
      false,
    ]);
    for (let y = rows.start; y < rows.end; y += 1)
      expect(Array.from(rowOf(frame.image, y))).toEqual(
        Array.from(rowOf(aligned.frame.image, y)),
      );
    expect(transfer).toEqual([
      frame.image.bands[1].buffer,
      frame.spans.start.buffer,
      frame.spans.end.buffer,
    ]);
  });

  it('reports a strip whose photo became unreadable and lets any other decode error through', async () => {
    const { serve } = await primed();
    const request = {
      type: 'warp-rows' as const,
      target: SCENE,
      homography: Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
      mesh: flatMesh(),
      kernel: SOFT_KERNEL,
      rows: { start: 0, end: 64 },
    };
    await expect(
      serve({ ...request, id: 9, file: blob('bad') }),
    ).resolves.toEqual({
      response: { type: 'unreadable', id: 9 },
      transfer: [],
    });
    await expect(
      serve({ ...request, id: 10, file: blob('crash') }),
    ).rejects.toThrow('disk on fire');
  });

  describe('the learned alignment', () => {
    const ASSETS = 'https://example.test/ml';

    async function withLearnedReference(count = 30) {
      const learning = gridLearning(count);
      const serve = createAlignService(decoders, isUnreadable, learning);
      const answer = await serve({
        type: 'learned-reference',
        id: 20,
        file: blob('scene'),
        target: SCENE,
        assetBase: ASSETS,
      });
      return { serve, learning, answer };
    }

    it("reads the network from the asked folder and keeps the reference's keypoints", async () => {
      const { learning, answer } = await withLearnedReference();
      expect(answer).toEqual({
        response: { type: 'learned-reference-set', id: 20 },
        transfer: [],
      });
      expect(learning.loaded).toEqual([ASSETS]);
    });

    it('aligns a frame the corner-based alignment skipped, and answers like align does', async () => {
      const { serve } = await withLearnedReference();
      const { response, transfer } = await serve({
        type: 'align-learned',
        id: 21,
        file: blob('shifted'),
        target: SCENE,
      });
      expect(response).toMatchObject({
        type: 'aligned',
        id: 21,
        matches: 30,
        inliers: 30,
      });
      if (response.type !== 'aligned') throw new Error('unreachable');
      expect(response.kernel).toBeDefined();
      expect(transfer.length).toBeGreaterThan(0);
    });

    it('skips a frame with too few learned matches', async () => {
      const { serve } = await withLearnedReference(10);
      const { response } = await serve({
        type: 'align-learned',
        id: 22,
        file: blob('shifted'),
        target: SCENE,
      });
      expect(response).toEqual({
        type: 'skipped',
        id: 22,
        matches: 10,
        inliers: 0,
      });
    });

    it('reports an unreadable reference and an unreadable frame instead of failing', async () => {
      const serve = createAlignService(decoders, isUnreadable, gridLearning());
      await expect(
        serve({
          type: 'learned-reference',
          id: 23,
          file: blob('bad'),
          target: SCENE,
          assetBase: ASSETS,
        }),
      ).resolves.toEqual({
        response: { type: 'unreadable', id: 23 },
        transfer: [],
      });
      const { serve: ready } = await withLearnedReference();
      await expect(
        ready({
          type: 'align-learned',
          id: 24,
          file: blob('bad'),
          target: SCENE,
        }),
      ).resolves.toEqual({
        response: { type: 'unreadable', id: 24 },
        transfer: [],
      });
    });

    it('lets a decode error that is not an unreadable file through', async () => {
      const serve = createAlignService(decoders, isUnreadable, gridLearning());
      await expect(
        serve({
          type: 'learned-reference',
          id: 25,
          file: blob('crash'),
          target: SCENE,
          assetBase: ASSETS,
        }),
      ).rejects.toThrow('disk on fire');
    });

    it('needs the reference first', async () => {
      const serve = createAlignService(decoders, isUnreadable, gridLearning());
      await expect(
        serve({
          type: 'align-learned',
          id: 26,
          file: blob('shifted'),
          target: SCENE,
        }),
      ).rejects.toThrow('learned-reference must come before align-learned');
    });
  });
});
