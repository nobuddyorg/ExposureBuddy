import { identityHomography, scaleHomography } from '../geometry/homography';
import { dilateMask } from '../effects/dilateMask';
import type { FoundInstances } from '../effects/instanceMask';
import type { DetectionDetail } from '../effects/detectionDetail';
import { emptySmearSum } from '../effects/smear';
import { bandedFromRgba, toRgba } from '../image/banded';
import { applyGain, estimateGain } from '../stack/exposure';
import { warpRgba } from '../warp/warp';
import type { GrayImage, Homography, RgbaImage, Size } from '../types';
import { ALIGNMENT_LONG_EDGE } from './budget';
import { spreadOut } from './blurFrames';
import { moverShadows, SHADOW_REACH_SHARE } from './moverShadows';
import { sortInstances } from './movingInstances';
import {
  frameDeviation,
  medianFrame,
  standingAreas,
  temporalDeviation,
} from './staticMovers';
import { addTrailFrame, MAX_TRAIL_FRAMES, type TrailSettings } from './trail';
import { trackAreas } from './trackAreas';
import type { Served } from './protocol';
import { transferablesOf } from './protocol';
import type {
  MoversTrail,
  SingleWorkerRequest,
  SingleWorkerResponse,
} from './singleProtocol';

/** How far a mover's mask is grown, as a share of the photo's long edge: the model's outline stops short of hair, shoes and soft edges. */
export const MOVER_MARGIN_SHARE = 0.012;

/** The browser-only steps the movers of a burst need, injected so they run in Node under test. */
export interface MoversSteps {
  decode(file: Blob, longEdge: number): Promise<RgbaImage>;
  /** The photo at exactly `size`. */
  decodeAt(file: Blob, size: Size): Promise<RgbaImage>;
  /** Per image, every detection of what can move (people, vehicles, animals) with its score; the model is loaded once for all. */
  segmentMovers(
    images: readonly RgbaImage[],
    options: {
      readonly assetBase: string;
      readonly detail: DetectionDetail;
      readonly onFrame: (done: number) => void;
    },
  ): Promise<FoundInstances[]>;
}

type MoversItems = Extract<
  SingleWorkerRequest,
  { type: 'movers-masks' }
>['items'];

/** Whether `homography` leaves everything where it is: the reference's own. */
function isIdentity(homography: Homography): boolean {
  const identity = identityHomography();
  return homography.every((entry, index) => entry === identity[index]);
}

/** `image` moved through `homography` onto the reference at `size`; the reference itself (the identity) is not touched. */
export function alignedTo(
  image: RgbaImage,
  homography: Homography,
  size: Size,
): RgbaImage {
  if (isIdentity(homography)) return image;
  return toRgba(warpRgba(image, homography, size).image);
}

/** Answers a burst's `movers-masks` and `movers-trail` in the single-photo worker, which alone carries the model. */
export function createMoversService(
  steps: MoversSteps,
  postProgress: (message: SingleWorkerResponse) => void,
) {
  const served = (
    response: SingleWorkerResponse,
    transfer: ArrayBuffer[],
  ): Served<SingleWorkerResponse> => ({ response, transfer });

  // The trails of the burst: a few frames, each decoded and aligned at the working size, their movers smeared along their paths.
  const smearedTrails = async (
    request: {
      readonly items: MoversItems;
      readonly working: Size;
      readonly trail: TrailSettings;
    },
    found: {
      readonly moving: readonly GrayImage[];
      readonly standing: readonly GrayImage[];
    },
    onFrame: (done: number, total: number) => void,
  ): Promise<MoversTrail> => {
    const { trail, items, working } = request;
    const chosen = spreadOut(
      items.map((_, index) => index),
      MAX_TRAIL_FRAMES,
    );
    onFrame(0, chosen.length);
    const tracked = trackAreas(chosen.map((index) => found.moving[index]));
    const sum = emptySmearSum(working);
    const reference = bandedFromRgba(
      await steps.decodeAt(
        items.filter((item) => isIdentity(item.homography))[0].file,
        working,
      ),
    );
    for (const [done, index] of chosen.entries()) {
      const { file, homography } = items[index];
      const decoded = await steps.decodeAt(file, working);
      // Exposed like the reference, as the stack holds the frame: a streak carries some of the ground around its mover.
      const placed = warpRgba(decoded, homography, working);
      applyGain(placed, estimateGain(placed, reference));
      addTrailFrame(
        sum,
        {
          image: toRgba(placed.image),
          moving: tracked[done],
          standing: found.standing[index],
        },
        trail,
      );
      onFrame(done + 1, chosen.length);
    }
    return { sum, frames: chosen.length };
  };

  // Masks an earlier search found: only the trails are drawn again, with the settings asked for now.
  const trailAgain = async (
    request: Extract<SingleWorkerRequest, { type: 'movers-trail' }>,
  ) => {
    const { id } = request;
    const trail = await smearedTrails(
      request,
      { moving: request.masks, standing: request.standing },
      (done, total) =>
        postProgress({
          type: 'movers-progress',
          id,
          phase: 'trail',
          done,
          total,
        }),
    );
    return served(
      { type: 'movers-trailed', id, trail },
      transferablesOf({ trail }),
    );
  };

  // The model's pass over some photos of the burst; another worker may search the others at the same time.
  const search = async (
    request: Extract<SingleWorkerRequest, { type: 'movers-search' }>,
  ) => {
    const { id, files, working } = request;
    const longEdge = Math.min(
      ALIGNMENT_LONG_EDGE,
      Math.max(working.width, working.height),
    );
    const frame = (done: number) =>
      postProgress({
        type: 'movers-progress',
        id,
        phase: 'search',
        done,
        total: files.length,
      });
    frame(0);
    const images: RgbaImage[] = [];
    for (const file of files) images.push(await steps.decode(file, longEdge));
    const found = await steps.segmentMovers(images, {
      assetBase: request.assetBase,
      detail: request.detail,
      onFrame: frame,
    });
    return served(
      { type: 'movers-searched', id, images, found },
      transferablesOf({ images, found }),
    );
  };

  const findMovers = async (
    request: Extract<SingleWorkerRequest, { type: 'movers-masks' }>,
  ) => {
    const { id, items, working } = request;
    const { images, found } = request.searched;
    const onReference = (index: number) =>
      scaleHomography(
        items[index].homography,
        images[index].width / working.width,
      );
    const aligned = images.map((image, index) =>
      alignedTo(image, onReference(index), image),
    );
    const median = medianFrame(aligned);
    const change = temporalDeviation(aligned, median);
    // Each detection is judged on its own before any growing: a statue next to a walker stays out, a faint walker that moves comes in.
    const sorted = found.map((instances, index) =>
      sortInstances(instances, {
        homography: onReference(index),
        motion: frameDeviation(aligned[index], median),
        change,
      }),
    );
    const share = (mask: GrayImage, fraction: number) =>
      Math.max(1, Math.round(fraction * Math.max(mask.width, mask.height)));
    const grow = (mask: GrayImage) =>
      dilateMask(mask, share(mask, MOVER_MARGIN_SHARE));
    const masks = sorted.map(({ moving }) => grow(moving));
    // Darker than the background beside a mover, in its own frame only: its shadow, which Remove leaves out with it.
    const shadows = masks.map((movers, index) =>
      moverShadows({
        frame: aligned[index],
        background: median,
        movers,
        reach: share(movers, SHADOW_REACH_SHARE),
      }),
    );
    // Still, but livelier than a statue: people who stand about, which the trails may blur; statues are left alone.
    const standing = sorted.map(({ still }) =>
      standingAreas(grow(still), change),
    );
    const { trail } = request;
    const trailed =
      trail &&
      (await smearedTrails(
        { items, working, trail },
        { moving: masks, standing },
        (done, total) =>
          postProgress({
            type: 'movers-progress',
            id,
            phase: 'trail',
            done,
            total,
          }),
      ));
    return served(
      {
        type: 'movers-masked',
        id,
        masks,
        standing,
        shadows,
        ...(trailed && { trail: trailed }),
      },
      transferablesOf({ masks, standing, shadows, trailed }),
    );
  };

  return { search, findMovers, trailAgain };
}
