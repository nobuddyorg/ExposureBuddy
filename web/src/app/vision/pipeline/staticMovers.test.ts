import { describe, expect, it } from 'vitest';

import {
  rectMask,
  solidImage,
  withRect,
} from '../effects/effects.test-support';
import {
  completedFrom,
  frameDeviation,
  medianFrame,
  sceneHiddenIn,
  sceneMedian,
  MIN_JUDGED_AREA,
  STATIC_LEVEL,
  STATUE_LEVEL,
  standingAreas,
  temporalDeviation,
} from './staticMovers';

const W = 60;
const H = 40;
const STATUE = { x: 2, y: 2, width: 16, height: 16 };
const WALKER_AT = (frame: number) => ({
  x: 20 + frame * 3,
  y: 15,
  width: 10,
  height: 12,
});

/** Five frames of one scene: a statue that never changes and a walker whose colour and place change. */
const frames = Array.from({ length: 5 }, (_, frame) =>
  withRect(
    withRect(solidImage(W, H, [100, 100, 100]), STATUE, [200, 180, 160]),
    WALKER_AT(frame),
    [40 + frame * 40, 0, 0],
  ),
);

describe('medianFrame', () => {
  it('is the per-pixel, per-channel median of the frames, and opaque', () => {
    const three = [
      [10, 200, 0],
      [30, 100, 5],
      [20, 150, 255],
    ].map((color) => solidImage(2, 1, color as [number, number, number]));
    expect(Array.from(medianFrame(three).data)).toEqual([
      20, 150, 5, 255, 20, 150, 5, 255,
    ]);
  });

  it('averages the two middle values of an even count', () => {
    const two = [10, 21].map((value) => solidImage(1, 1, [value, 0, 0]));
    expect(medianFrame(two).data[0]).toBe(16);
  });

  it('is the statue where it never changes and the background where the walker passes once', () => {
    const median = medianFrame(frames);
    expect(
      Array.from(median.data.subarray((5 * W + 5) * 4, (5 * W + 5) * 4 + 3)),
    ).toEqual([200, 180, 160]);
    expect(median.data[(20 * W + 20) * 4]).toBe(100);
  });

  it('is empty for no frames', () => {
    expect(medianFrame([])).toMatchObject({ width: 0, height: 0 });
  });
});

describe('sceneMedian', () => {
  /** One-pixel frames, red as listed; `covered` says which of them a detection covers there. */
  const sceneOf = (reds: readonly number[], covered: readonly boolean[]) => {
    const shown = reds.map((red) => solidImage(1, 1, [red, 7, 9]));
    const scene = sceneMedian(shown, {
      median: medianFrame(shown),
      hidden: covered.map((is) => Uint8Array.of(is ? 1 : 0)),
    });
    return Array.from(scene.data);
  };

  it('takes the median of the frames whose detections leave the pixel free', () => {
    expect(
      sceneOf([10, 30, 50, 200, 220], [false, false, false, true, true]),
    ).toEqual([30, 7, 9, 255]);
    // Of two photos the plain median is the mean of both, half a mover.
    expect(sceneOf([40, 100], [true, false])).toEqual([100, 7, 9, 255]);
  });

  it('keeps the plain median where every frame has a detection, and where none has', () => {
    expect(sceneOf([10, 30, 50], [true, true, true])[0]).toBe(30);
    expect(sceneOf([10, 30, 50], [false, false, false])[0]).toBe(30);
  });

  it('needs a quarter of the frames to show the scene: one odd frame of five is not enough', () => {
    expect(sceneOf([10, 10, 10, 90], [true, true, true, false])[0]).toBe(90);
    expect(
      sceneOf([10, 10, 10, 10, 90], [true, true, true, true, false])[0],
    ).toBe(10);
  });

  it('changes only the pixels detections cover, and not the median it was given', () => {
    const shown = [10, 20, 60].map((red) => solidImage(3, 2, [red, red, red]));
    const median = medianFrame(shown);
    const scene = sceneMedian(shown, {
      median,
      hidden: [[4], [4], []].map((marked) =>
        Uint8Array.from({ length: 6 }, (_, pixel) =>
          marked.includes(pixel) ? 1 : 0,
        ),
      ),
    });
    expect(scene).toMatchObject({ width: 3, height: 2 });
    const reds = (image: typeof scene) =>
      Array.from({ length: 6 }, (_, pixel) => image.data[pixel * 4]);
    expect(reds(scene)).toEqual([20, 20, 20, 20, 60, 20]);
    expect(reds(median)).toEqual([20, 20, 20, 20, 20, 20]);
  });
});

describe('completedFrom', () => {
  it('shows the photo where it reaches and the reference everywhere else, neither changed', () => {
    const frame = solidImage(4, 3, [1, 2, 3]);
    const reference = solidImage(4, 3, [7, 8, 9]);
    const spans = {
      start: Int32Array.of(0, 1, 3),
      end: Int32Array.of(4, 3, 1),
    };
    const whole = completedFrom(reference, frame, spans);
    expect(whole).toMatchObject({ width: 4, height: 3 });
    const reds = (image: typeof whole) =>
      Array.from({ length: 12 }, (_, pixel) => image.data[pixel * 4]);
    expect(reds(whole)).toEqual([1, 1, 1, 1, 7, 1, 1, 7, 7, 7, 7, 7]);
    expect([...whole.data.subarray(16, 24)]).toEqual([
      7, 8, 9, 255, 1, 2, 3, 255,
    ]);
    expect(new Set([...reds(frame), ...reds(reference)])).toEqual(
      new Set([1, 7]),
    );
    expect(reference.data[4]).toBe(7);
  });
});

describe('sceneHiddenIn', () => {
  it('marks the detections and what the photo does not reach, row by row', () => {
    const spans = {
      start: Int32Array.of(0, 1, 2),
      end: Int32Array.of(4, 3, 2),
    };
    const detections = [Uint32Array.of(1), Uint32Array.of(1, 6)];
    expect([
      ...sceneHiddenIn(spans, detections, { width: 4, height: 3 }),
    ]).toEqual([0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1, 1]);
  });
});

describe('frameDeviation', () => {
  const median = medianFrame(frames);

  it('is 0 where a frame agrees with the median, and the mean channel distance where it does not', () => {
    const deviation = frameDeviation(frames[0], median);
    expect(deviation[5 * W + 5]).toBe(0);
    // The first walker, red 40 where the median is grey 100: (60 + 100 + 100) / 3.
    expect(deviation[20 * W + 20]).toBeCloseTo(260 / 3, 4);
  });
});

describe('temporalDeviation', () => {
  it('is 0 where the frames agree and large where one differs', () => {
    const deviation = temporalDeviation(frames, medianFrame(frames));
    expect(deviation[5 * W + 5]).toBe(0);
    expect(deviation[20 * W + 25]).toBeGreaterThan(20);
  });

  it('is the mean distance from the median over frames and channels', () => {
    const three = [10, 10, 40].map((value) =>
      solidImage(1, 1, [value, value, value]),
    );
    // Median 10; the distances are 0, 0 and 30: a mean of 10.
    expect(temporalDeviation(three, medianFrame(three))[0]).toBeCloseTo(10, 5);
  });

  it("spreads a lone walker thin: one frame of five far from the median is a fifth of that frame's deviation", () => {
    const median = medianFrame(frames);
    const change = temporalDeviation(frames, median);
    expect(change[20 * W + 20]).toBeCloseTo(
      frameDeviation(frames[0], median)[20 * W + 20] / 5,
      4,
    );
  });

  it('is empty for no frames', () => {
    expect(temporalDeviation([], medianFrame([])).length).toBe(0);
  });
});

describe('standingAreas', () => {
  const BOX = { x: 5, y: 5, width: 20, height: 12 };
  const levelled = (level: number) => new Float32Array(W * H).fill(level);
  const none = () => new Uint8Array(W * H);

  it('takes an area that is still but livelier than a statue', () => {
    const mask = rectMask(W, H, BOX);
    expect([...standingAreas(mask, levelled(16)).data]).toEqual([...mask.data]);
  });

  it('leaves a statue, a mover, and an area too small to judge', () => {
    const mask = rectMask(W, H, BOX);
    expect([...standingAreas(mask, levelled(10)).data]).toEqual([...none()]);
    expect([...standingAreas(mask, levelled(20)).data]).toEqual([...none()]);
    const tiny = rectMask(W, H, { x: 2, y: 2, width: 4, height: 4 });
    expect([...standingAreas(tiny, levelled(16)).data]).toEqual([...none()]);
  });

  it('judges an area of exactly the minimum size', () => {
    const exact = rectMask(W, H, { x: 2, y: 2, width: 20, height: 10 });
    expect(20 * 10).toBe(MIN_JUDGED_AREA);
    expect([...standingAreas(exact, levelled(16)).data]).toEqual([
      ...exact.data,
    ]);
  });

  it('draws the line at the statue level, inclusive, and below the static level', () => {
    const mask = rectMask(W, H, BOX);
    const kept = (level: number) =>
      standingAreas(mask, levelled(level)).data.some((value) => value > 0);
    expect(kept(STATUE_LEVEL - 0.1)).toBe(false);
    expect(kept(STATUE_LEVEL)).toBe(true);
    expect(kept(STATIC_LEVEL - 0.1)).toBe(true);
    expect(kept(STATIC_LEVEL)).toBe(false);
  });
});
