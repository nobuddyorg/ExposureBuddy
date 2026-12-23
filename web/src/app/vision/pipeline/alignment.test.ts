import { SHARP_KERNEL, SOFT_KERNEL } from '../warp/warp';
import { describe, expect, it } from 'vitest';

import { toRgba as bandedToRgba } from '../image/banded';
import { detectAndDescribe } from '../features/orb';
import { mulberry32, standardNormal } from '../features/random';
import { flatGray, texturedScene } from '../features/synthetic.test-support';
import { identityHomography } from '../geometry/homography';
import { boxBlurGray } from '../image/blur';
import { matchDescriptors } from '../matching/hamming';
import type { RansacResult } from '../types';
import {
  MIN_INLIERS,
  MIN_INLIER_RATIO,
  alignToReference,
  analyseReference,
  explainsEnough,
} from './alignment';
import { toRgba } from './images.test-support';

const image = toRgba(texturedScene(200, 150, 3));
const analysis = analyseReference(image);
const reference = analysis;
const referenceSharpness = analysis.sharpness;

function fit(inlierCount: number, scale = 1): RansacResult {
  const homography = identityHomography();
  homography[0] = scale;
  homography[4] = scale;
  return { homography, inlierMask: new Uint8Array(0), inlierCount };
}

describe('explainsEnough', () => {
  it('needs the minimum count and the minimum share, both inclusive', () => {
    expect(explainsEnough(MIN_INLIERS, MIN_INLIERS / MIN_INLIER_RATIO)).toBe(
      true,
    );
    expect(explainsEnough(MIN_INLIERS - 1, MIN_INLIERS - 1)).toBe(false);
    expect(
      explainsEnough(MIN_INLIERS, MIN_INLIERS / MIN_INLIER_RATIO + 1),
    ).toBe(false);
    expect(explainsEnough(MIN_INLIERS + 5, MIN_INLIERS + 5)).toBe(true);
  });
});

describe('alignToReference', () => {
  it('skips a frame with nothing to match, without estimating anything', () => {
    const flat = toRgba(flatGray(200, 150, 128));
    const outcome = alignToReference(flat, reference, {
      estimate: () => {
        throw new Error('must not be reached');
      },
    });
    expect(outcome).toEqual({ kind: 'skipped', matches: 0, inliers: 0 });
  });
});

describe('the smoothing before the feature search', () => {
  const clean = texturedScene(200, 150, 3);
  const random = mulberry32(8);
  const noisy = {
    ...clean,
    data: clean.data.map((value) =>
      Math.min(255, Math.max(0, value + 6 * standardNormal(random))),
    ),
  };

  it('is chosen by the noise of the reference', () => {
    expect(reference.smoothingRadius).toBe(0);
    expect(analyseReference(toRgba(noisy)).smoothingRadius).toBe(1);
  });

  it('is the reference’s for a frame that is noisier than it, whose own noise still picks the kernel', () => {
    const matchesAt = (radius: number) =>
      matchDescriptors(
        detectAndDescribe(boxBlurGray(noisy, radius)),
        reference.features,
      ).length;
    const outcome = alignToReference(toRgba(noisy), reference, {
      estimate: (source) => fit(source.length),
    });
    expect(matchesAt(0)).not.toBe(matchesAt(1));
    expect(outcome.matches).toBe(matchesAt(0));
    expect(outcome).toMatchObject({ kind: 'aligned', kernel: SOFT_KERNEL });
  });
});

describe('alignToReference with an injected fit', () => {
  it('skips the frame when no model can be estimated', () => {
    const outcome = alignToReference(image, reference, {
      estimate: () => null,
    });
    expect(outcome.kind).toBe('skipped');
    expect(outcome.matches).toBeGreaterThan(MIN_INLIERS);
    expect(outcome.inliers).toBe(0);
  });

  it('skips the frame when the model explains too few matches', () => {
    const outcome = alignToReference(image, reference, {
      estimate: () => fit(MIN_INLIERS - 1),
    });
    expect(outcome).toMatchObject({
      kind: 'skipped',
      inliers: MIN_INLIERS - 1,
    });
  });

  it('skips the frame when the inliers are too small a share of the matches', () => {
    const outcome = alignToReference(image, reference, {
      estimate: () => fit(MIN_INLIERS),
    });
    // The premise: enough inliers in absolute terms, too few relative to the matches.
    expect(MIN_INLIERS).toBeLessThan(MIN_INLIER_RATIO * outcome.matches);
    expect(outcome).toMatchObject({ kind: 'skipped', inliers: MIN_INLIERS });
  });

  it('skips the frame when the model is not a plausible burst motion', () => {
    const outcome = alignToReference(image, reference, {
      estimate: (source) => fit(source.length, 3),
    });
    expect(outcome).toMatchObject({ kind: 'skipped' });
    expect(outcome.inliers).toBe(outcome.matches);
  });

  it('warps the frame with a model that explains the matches', () => {
    const outcome = alignToReference(image, reference, {
      estimate: (source) => fit(source.length),
    });
    expect(outcome.kind).toBe('aligned');
    if (outcome.kind !== 'aligned') throw new Error('unreachable');
    expect(bandedToRgba(outcome.frame.image)).toEqual(image);
    expect(Array.from(outcome.homography)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    // The frame is the reference itself, so it is exactly as crisp, measured the same way.
    expect(referenceSharpness).toBeGreaterThan(0);
    expect(outcome.sharpness).toBe(referenceSharpness);
    // A clean synthetic frame has next to no noise, so it is resampled with the sharp kernel.
    expect(outcome.kernel).toBe(SHARP_KERNEL);
    // Every square of the reference is found where it was: nothing left over, so nothing is moved.
    expect(outcome.agreement).toBe(1);
    expect(outcome.mesh).toMatchObject({
      columns: reference.squares.columns,
      rows: reference.squares.rows,
    });
    expect(outcome.mesh.dx.every((value) => value === 0)).toBe(true);
    expect(outcome.mesh.dy.every((value) => value === 0)).toBe(true);
    expect(Array.from(outcome.frame.spans.start)).toEqual(
      Array(image.height).fill(0),
    );
    expect(Array.from(outcome.frame.spans.end)).toEqual(
      Array(image.height).fill(image.width),
    );
  });
});
