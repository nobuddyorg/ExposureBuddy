import { detectAndDescribe } from '../features/orb';
import { isSaneHomography, scaleHomography } from '../geometry/homography';
import { ransacHomography } from '../geometry/ransac';
import { boxBlurGray } from '../image/blur';
import { rgbaToGray } from '../image/gray';
import { denoiseRadius, noiseLevel } from '../image/noiseLevel';
import { resizeGray } from '../image/resize';
import { fitWithin } from '../image/fitWithin';
import { sharpness } from '../image/sharpness';
import { matchDescriptors } from '../matching/hamming';
import type {
  AlignedFrame,
  FeatureSet,
  GrayImage,
  Homography,
  Point,
  RansacResult,
  RgbaImage,
  Size,
} from '../types';
import type { DisplacementMesh } from '../warp/mesh';
import { chooseSquares, type ReferenceSquares } from '../warp/meshSquares';
import { measureMesh } from '../warp/residualMesh';
import { kernelForNoise, warpPlaced, type WarpKernel } from '../warp/warp';
import { ALIGNMENT_LONG_EDGE } from './budget';

/** Fewer inliers than this, or a smaller share of the matches, and the frame is skipped rather than guessed at. */
export const MIN_INLIERS = 20;
export const MIN_INLIER_RATIO = 0.25;

/** Whether `inlierCount` inliers out of `matchCount` matches are enough to trust a fit. */
export function explainsEnough(
  inlierCount: number,
  matchCount: number,
): boolean {
  return (
    inlierCount >= MIN_INLIERS && inlierCount >= MIN_INLIER_RATIO * matchCount
  );
}

export type AlignOutcome =
  | {
      readonly kind: 'aligned';
      readonly frame: AlignedFrame;
      /** Frame → reference at the working size. */
      readonly homography: Homography;
      /** What the homography left, measured at the working size and warped away with it. */
      readonly mesh: DisplacementMesh;
      /** The share of the reference's squares found again in the frame (residualMesh.ts): a frame far below its burst is not aligned. */
      readonly agreement: number;
      readonly matches: number;
      readonly inliers: number;
      /** How crisp the frame is at the alignment size (image/sharpness.ts). */
      readonly sharpness: number;
      /** The sampling kernel the frame was warped with, chosen by its noise; a strip is warped with it again. */
      readonly kernel: WarpKernel;
    }
  | {
      readonly kind: 'skipped';
      readonly matches: number;
      readonly inliers: number;
    };

export interface ReferenceAnalysis {
  /** ORB features at the alignment size; the set's width/height are that size. */
  readonly features: FeatureSet;
  /** How crisp the reference is at that size, to judge the other frames against. */
  readonly sharpness: number;
  /** The reference's squares at the working size, which every frame's leftover shift is measured on. */
  readonly squares: ReferenceSquares;
  /** How far the reference was box-blurred before its features were found; every frame is blurred alike, or the features match far less often. */
  readonly smoothingRadius: number;
}

/** What a frame is aligned to: the reference's features, how they were found, and its squares. */
export type AlignReference = Pick<
  ReferenceAnalysis,
  'features' | 'squares' | 'smoothingRadius'
>;

/** The reference's features and sharpness from a grayscale copy at the alignment size, its squares from one at the working size. */
export function analyseReference(image: RgbaImage): ReferenceAnalysis {
  const workingGray = rgbaToGray(image);
  const gray = resizeGray(workingGray, fitWithin(image, ALIGNMENT_LONG_EDGE));
  // Noise makes corners that no other frame has, so the search runs on a copy smoothed as far as the noise calls for.
  const smoothingRadius = denoiseRadius(noiseLevel(gray));
  return {
    features: detectAndDescribe(boxBlurGray(gray, smoothingRadius)),
    sharpness: sharpness(gray),
    squares: chooseSquares(workingGray),
    smoothingRadius,
  };
}

export type HomographyEstimator = (
  source: readonly Point[],
  target: readonly Point[],
) => RansacResult | null;

export interface AlignOptions {
  /** The robust fit, RANSAC by default; injected so the failure paths can be driven deterministically. */
  readonly estimate: HomographyEstimator;
}

const DEFAULT_ALIGN_OPTIONS: AlignOptions = {
  estimate: (source, target) => ransacHomography(source, target),
};

function skipped(matches: number, inliers: number): AlignOutcome {
  return { kind: 'skipped', matches, inliers };
}

/** Warps `image` (same working size as the reference) into the reference frame, or reports why it could not. */
export function alignToReference(
  image: RgbaImage,
  reference: AlignReference,
  options: Partial<AlignOptions> = {},
): AlignOutcome {
  const { estimate } = { ...DEFAULT_ALIGN_OPTIONS, ...options };
  const workingGray = rgbaToGray(image);
  const gray = resizeGray(workingGray, reference.features);
  const features = detectAndDescribe(
    boxBlurGray(gray, reference.smoothingRadius),
  );
  const matches = matchDescriptors(features, reference.features);
  // Even a perfect fit could not be trusted on too few matches, so none is attempted.
  if (!explainsEnough(matches.length, matches.length)) {
    return skipped(matches.length, 0);
  }

  return alignFromPairs(
    {
      image,
      workingGray,
      gray,
      size: reference.features,
      estimate,
      squares: reference.squares,
    },
    {
      source: matches.map((match) => features.keypoints[match.queryIndex]),
      target: matches.map(
        (match) => reference.features.keypoints[match.trainIndex],
      ),
    },
  );
}

/**
 * Fits a homography to `pairs` (frame point, reference point, at the alignment size `size`), measures what it left against the
 * reference's squares and warps `image` with both; skipped when the fit explains too few of the pairs or is not a sane camera move.
 */
export function alignFromPairs(
  frame: {
    readonly image: RgbaImage;
    /** The frame's grey copy at the working size, and at the alignment size. */
    readonly workingGray: GrayImage;
    readonly gray: GrayImage;
    readonly size: Size;
    readonly estimate: HomographyEstimator;
    readonly squares: ReferenceSquares;
  },
  pairs: {
    readonly source: readonly Point[];
    readonly target: readonly Point[];
  },
): AlignOutcome {
  const { image, gray, size, estimate } = frame;
  const { source, target } = pairs;
  const fit = estimate(source, target);
  if (!fit) return skipped(source.length, 0);

  if (
    !explainsEnough(fit.inlierCount, source.length) ||
    !isSaneHomography(fit.homography, size)
  ) {
    return skipped(source.length, fit.inlierCount);
  }

  const kernel = kernelForNoise(noiseLevel(gray));
  const toWorking = scaleHomography(fit.homography, image.width / size.width);
  const { mesh, agreement } = measureMesh(
    frame.workingGray,
    toWorking,
    frame.squares,
  );
  return {
    kind: 'aligned',
    frame: warpPlaced(image, { homography: toWorking, mesh, kernel }, image),
    homography: toWorking,
    mesh,
    agreement,
    matches: source.length,
    inliers: fit.inlierCount,
    sharpness: sharpness(gray),
    kernel,
  };
}
