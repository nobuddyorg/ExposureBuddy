import { rgbaToGray } from '../../vision/image/gray';
import { indices } from '../../vision/indices';
import { hiddenFlagsOfRow } from '../../vision/stack/hiddenFrames';
import { laplacianVariance } from '../../vision/quality/laplacianVariance';
import {
  regionResidual,
  type RegionResidual,
} from '../../vision/quality/patchShift';
import {
  regionDeviation,
  type ColourDeviation,
} from '../../vision/quality/regionDeviation';
import type { FrameReport, Rect, RgbaImage } from '../../vision/types';
import {
  requireMarkedInside,
  scaled,
  withinCrop,
  type MarkedRect,
} from './burstRegions.test-support';
import {
  RESIDUAL_PATCH,
  SEARCH_RADIUS,
  type BurstRun,
} from './burstRun.test-support';

/** A picture the measures look at, crop-sized: the reference, the opening render or one background. */
export interface Picture {
  readonly name: string;
  readonly image: RgbaImage;
  /** How long it took to render, for a render; 0 for the reference. */
  readonly seconds: number;
}

interface FrameResidual {
  readonly report: FrameReport;
  /** One per static patch, in the regions file's order. */
  readonly regions: readonly RegionResidual[];
}

interface PatchSharpness {
  readonly patch: MarkedRect;
  /** The variance of the Laplacian of each picture over the patch, in the order the pictures were given. */
  readonly variances: readonly number[];
}

export interface BurstScores {
  readonly residuals: readonly FrameResidual[];
  readonly sharpness: readonly PatchSharpness[];
  /** Per picture, how far the ground region strays from its own median colour. */
  readonly ground: readonly ColourDeviation[];
  /** The share of the ground region every photo's mask hides, so the fill stands in for it; 0 without movers. */
  readonly groundUnseen: number;
}

/** The share of `rect` (crop coordinates) where every mask the stack was given hides the pixel. */
function unseenShare(run: BurstRun, rect: Rect): number {
  if (run.masks.length === 0) return 0;
  const flags = new Uint8Array(run.masks.length);
  let unseen = 0;
  for (const y of indices(rect.height)) {
    const shown = hiddenFlagsOfRow(
      run.masks,
      run.plan,
      run.crop.y + rect.y + y,
    );
    for (const x of indices(rect.width))
      if (!shown(run.crop.x + rect.x + x, flags)) unseen += 1;
  }
  return unseen / (rect.width * rect.height);
}

/** Where a region marked on the reference photo lies in the crop-sized pictures. */
function inPictures(run: BurstRun, region: MarkedRect): Rect {
  const rect = withinCrop(
    scaled(region, run.plan.width / run.source.width),
    run.crop,
  );
  requireMarkedInside(region.name, run.crop, rect);
  return rect;
}

/** Every frame the pipeline warped, with the residual left in each static patch. */
function residualsOf(run: BurstRun): FrameResidual[] {
  return run.result.frames.flatMap((report) => {
    const windows = run.frameWindows.get(report.index);
    if (!windows) return [];
    return [
      {
        report,
        regions: windows.map((frame, patch) =>
          regionResidual(
            { reference: run.referenceWindows[patch], frame },
            { size: RESIDUAL_PATCH, radius: SEARCH_RADIUS },
          ),
        ),
      },
    ];
  });
}

/** The three measures of one burst, over `pictures` (the reference first). */
export function scoreBurst(
  run: BurstRun,
  regions: {
    readonly patches: readonly MarkedRect[];
    readonly ground: MarkedRect;
  },
  pictures: readonly Picture[],
): BurstScores {
  const grays = pictures.map((picture) => rgbaToGray(picture.image));
  const ground = inPictures(run, regions.ground);
  return {
    residuals: residualsOf(run),
    sharpness: regions.patches.map((patch) => {
      const rect = inPictures(run, patch);
      return {
        patch,
        variances: grays.map((gray) => laplacianVariance(gray, rect)),
      };
    }),
    ground: pictures.map((picture) => regionDeviation(picture.image, ground)),
    groundUnseen: unseenShare(run, ground),
  };
}
