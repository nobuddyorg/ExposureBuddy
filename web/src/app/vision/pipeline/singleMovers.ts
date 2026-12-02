import { identityHomography, scaleHomography } from '../geometry/homography';
import { dilateMask } from '../effects/mask';
import type { DetectionDetail } from '../effects/tiles';
import { warpMask } from '../effects/warpMask';
import { emptySmearSum } from '../effects/smear';
import { toRgba } from '../image/banded';
import { warpRgba } from '../warp/warp';
import type { GrayImage, Homography, RgbaImage, Size } from '../types';
import { ALIGNMENT_LONG_EDGE } from './budget';
import { spreadOut } from './blurFrames';
import {
  standingAreas,
  temporalDeviation,
  withoutStaticAreas,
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
  /** One mask per image of everything that moves (people, vehicles, animals), 255 on it; the model is loaded once for all. */
  segmentMovers(
    images: readonly RgbaImage[],
    options: {
      readonly assetBase: string;
      readonly detail: DetectionDetail;
      readonly onFrame: (done: number) => void;
    },
  ): Promise<GrayImage[]>;
}

type MoversItems = Extract<
  SingleWorkerRequest,
  { type: 'movers-masks' }
>['items'];

/** `image` moved through `homography` onto the reference at `size`; the reference itself (the identity) is not touched. */
export function alignedTo(
  image: RgbaImage,
  homography: Homography,
  size: Size,
): RgbaImage {
  const identity = identityHomography();
  if (homography.every((entry, index) => entry === identity[index]))
    return image;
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
    for (const [done, index] of chosen.entries()) {
      const decoded = await steps.decodeAt(items[index].file, working);
      addTrailFrame(
        sum,
        {
          image: alignedTo(decoded, items[index].homography, working),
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
    const moved = found.map((mask, index) =>
      dilateMask(
        warpMask(
          mask,
          scaleHomography(
            items[index].homography,
            images[index].width / working.width,
          ),
        ),
        Math.max(
          1,
          Math.round(MOVER_MARGIN_SHARE * Math.max(mask.width, mask.height)),
        ),
      ),
    );
    // The model also takes statues and reliefs for people in some frames; what does not change between the frames is not a mover.
    const deviation = temporalDeviation(
      images.map((image, index) =>
        alignedTo(
          image,
          scaleHomography(items[index].homography, image.width / working.width),
          image,
        ),
      ),
    );
    const masks = moved.map((mask) => withoutStaticAreas(mask, deviation));
    // Still, but livelier than a statue: people who stand about, which the trails may blur; statues are left alone.
    const standing = moved.map((mask) => standingAreas(mask, deviation));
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
        ...(trailed && { trail: trailed }),
      },
      transferablesOf({ masks, standing, trailed }),
    );
  };

  return { search, findMovers, trailAgain };
}
