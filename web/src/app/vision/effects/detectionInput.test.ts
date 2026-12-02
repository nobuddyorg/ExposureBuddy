import { describe, expect, it } from 'vitest';

import { toInputTensor } from './detectionInput';
import { solidImage, withRect } from './effects.test-support';

const normalised = (value: number, channel: number) =>
  (value / 255 - [0.485, 0.456, 0.406][channel]) /
  [0.229, 0.224, 0.225][channel];

describe('toInputTensor', () => {
  it("normalises every channel with ImageNet's mean and deviation, red plane, then green, then blue", () => {
    const tensor = toInputTensor(
      solidImage(5, 3, [255, 0, 51]),
      { x: 0, y: 0, width: 5, height: 3 },
      2,
    );
    expect(tensor).toHaveLength(12);
    const expected = [255, 0, 51].flatMap((value, channel) =>
      Array<number>(4).fill(normalised(value, channel)),
    );
    tensor.forEach((value, index) =>
      expect(value).toBeCloseTo(expected[index], 5),
    );
  });

  it('reads only the region, its pixels one to one when the region is the resolution', () => {
    const image = withRect(
      solidImage(6, 4, [0, 0, 0]),
      { x: 3, y: 1, width: 2, height: 2 },
      [200, 100, 50],
    );
    const tensor = toInputTensor(image, { x: 3, y: 1, width: 2, height: 2 }, 2);
    [200, 100, 50].forEach((value, channel) =>
      tensor
        .subarray(channel * 4, channel * 4 + 4)
        .forEach((sample) =>
          expect(sample).toBeCloseTo(normalised(value, channel), 5),
        ),
    );
  });

  it('keeps rows and columns apart and in order', () => {
    const image = withRect(
      solidImage(2, 2, [0, 0, 0]),
      { x: 1, y: 0, width: 1, height: 1 },
      [255, 255, 255],
    );
    const red = toInputTensor(
      image,
      { x: 0, y: 0, width: 2, height: 2 },
      2,
    ).subarray(0, 4);
    expect(Array.from(red, (value) => value > 0)).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it('stretches the region bilinearly, without antialiasing, onto the resolution', () => {
    const image = withRect(
      solidImage(2, 1, [0, 0, 0]),
      { x: 1, y: 0, width: 1, height: 1 },
      [255, 255, 255],
    );
    const red = toInputTensor(
      image,
      { x: 0, y: 0, width: 2, height: 1 },
      4,
    ).subarray(0, 4);
    // Taps for 2 → 4: the first sample is pixel 0, then a quarter, three quarters, then pixel 1.
    [0, 0.25 * 255, 0.75 * 255, 255].forEach((value, index) =>
      expect(red[index]).toBeCloseTo(normalised(value, 0), 5),
    );
  });
});
