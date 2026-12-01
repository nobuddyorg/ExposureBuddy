import { identityHomography, scaleHomography } from '../geometry/homography';
import { dilateMask, maskCoverage, resizeMask } from '../effects/mask';
import {
  growRadius,
  prepareScene,
  renderScene,
  type Scene,
} from '../effects/render';
import type { DetectionDetail } from '../effects/tiles';
import { warpMask } from '../effects/warpMask';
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
import { emptySmearSum } from '../effects/smear';
import { addTrailFrame, MAX_TRAIL_FRAMES, type TrailSettings } from './trail';
import { trackAreas } from './trackAreas';
import type { Served } from './protocol';
import { transferablesOf, unexpectedRequest } from './protocol';
import type {
  MoversPhase,
  MoversTrail,
  SingleStage,
  SingleWorkerRequest,
  SingleWorkerResponse,
} from './singleProtocol';

/** Fewer people pixels than this share of the photo are taken for noise in the segmenter's output, not for a person. */
export const MIN_PERSON_COVERAGE = 0.002;

/** How far a mover's mask is grown, as a share of the photo's long edge: the model's outline stops short of hair, shoes and soft edges. */
export const MOVER_MARGIN_SHARE = 0.012;

/** The browser-only steps, injected so the service runs in Node under test. */
export interface SingleSteps {
  decode(file: Blob, longEdge: number): Promise<RgbaImage>;
  /** The photo at exactly `size`. */
  decodeAt(file: Blob, size: Size): Promise<RgbaImage>;
  /** The mask of the people in `image`, 255 on a person; reports each stage with its progress as it goes. */
  segmentPeople(
    image: RgbaImage,
    options: {
      readonly assetBase: string;
      readonly detail: DetectionDetail;
      readonly onProgress: (
        stage: SingleStage,
        done: number,
        total: number,
      ) => void;
    },
  ): Promise<GrayImage>;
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

export type SingleService = (
  request: SingleWorkerRequest,
) => Promise<Served<SingleWorkerResponse>>;

interface Prepared {
  readonly image: RgbaImage;
  /** What the model found, before any growing. */
  readonly mask: GrayImage;
  readonly scene: Scene;
  /** The `grow` the scene was built with. */
  readonly grow: number;
}

type MoversItems = Extract<
  SingleWorkerRequest,
  { type: 'movers-masks' }
>['items'];

/** `image` moved through `homography` onto the reference at `size`; the reference itself (the identity) is not touched. */
function alignedTo(
  image: RgbaImage,
  homography: Homography,
  size: Size,
): RgbaImage {
  const identity = identityHomography();
  if (homography.every((entry, index) => entry === identity[index]))
    return image;
  return toRgba(warpRgba(image, homography, size).image);
}

/** Answers the single-photo worker's requests: prepares one photo, then renders it with any effect, as often as asked. */
export function createSingleService(
  steps: SingleSteps,
  postProgress: (message: SingleWorkerResponse) => void,
): SingleService {
  let prepared: Prepared | null = null;

  const served = (
    response: SingleWorkerResponse,
    transfer: ArrayBuffer[] = [],
  ): Served<SingleWorkerResponse> => ({ response, transfer });

  const preparedOrThrow = (): Prepared => {
    if (!prepared) throw new Error('No photo with people has been prepared.');
    return prepared;
  };

  // The scene is rebuilt only when the mask's growth changes: the plate behind the people depends on it.
  const grownScene = (grow: number): Scene => {
    const current = preparedOrThrow();
    if (grow === current.grow) return current.scene;
    const grown = dilateMask(current.mask, growRadius(grow, current.image));
    // Growing a mask that has people never empties it, so the fallback is never used.
    const scene = prepareScene(current.image, grown) ?? current.scene;
    prepared = { ...current, scene, grow };
    return scene;
  };

  const rendered = (id: number, image: RgbaImage) =>
    served({ type: 'single-rendered', id, image }, transferablesOf(image));

  // The effect and the export run at the output size: the photo decoded again unless it already is, the mask stretched onto it.
  const atOutputSize = async (
    request: Extract<SingleWorkerRequest, { type: 'single-prepare' }>,
    detected: { readonly seen: RgbaImage; readonly found: GrayImage },
  ): Promise<Prepared | null> => {
    const image =
      request.longEdge === request.detectionLongEdge
        ? detected.seen
        : await steps.decode(request.file, request.longEdge);
    const mask = resizeMask(detected.found, image);
    const scene = prepareScene(image, mask);
    return scene && { image, mask, scene, grow: 0 };
  };

  const prepare = async (
    request: Extract<SingleWorkerRequest, { type: 'single-prepare' }>,
  ) => {
    const { id } = request;
    const progress = (stage: SingleStage, done: number, total: number) =>
      postProgress({ type: 'single-progress', id, stage, done, total });
    prepared = null;
    progress('decode', 0, 1);
    const seen = await steps.decode(request.file, request.detectionLongEdge);
    const found = await steps.segmentPeople(seen, {
      assetBase: request.assetBase,
      detail: request.detail,
      onProgress: progress,
    });
    progress('prepare', 0, 1);
    prepared =
      maskCoverage(found) < MIN_PERSON_COVERAGE
        ? null
        : await atOutputSize(request, { seen, found });
    const { width, height } = prepared?.image ?? seen;
    return served({
      type: 'single-prepared',
      id,
      width,
      height,
      found: prepared !== null,
    });
  };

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

  const findMovers = async (
    request: Extract<SingleWorkerRequest, { type: 'movers-masks' }>,
  ) => {
    const { id, items, working } = request;
    const longEdge = Math.min(
      ALIGNMENT_LONG_EDGE,
      Math.max(working.width, working.height),
    );
    const progress = (phase: MoversPhase, done: number, total: number) =>
      postProgress({ type: 'movers-progress', id, phase, done, total });
    const frame = (done: number) => progress('search', done, items.length);
    frame(0);
    const images: RgbaImage[] = [];
    for (const item of items)
      images.push(await steps.decode(item.file, longEdge));
    const found = await steps.segmentMovers(images, {
      assetBase: request.assetBase,
      detail: request.detail,
      onFrame: frame,
    });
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
        (done, total) => progress('trail', done, total),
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

  return async (request) => {
    switch (request.type) {
      case 'movers-masks':
        return findMovers(request);
      case 'movers-trail':
        return trailAgain(request);
      case 'single-prepare':
        return prepare(request);
      case 'single-render':
        return rendered(
          request.id,
          renderScene(grownScene(request.params.grow), request.params),
        );
      case 'single-render-original': {
        const { image } = preparedOrThrow();
        // A copy: the answer is moved out of the worker, and the photo has to stay for the next render.
        return rendered(request.id, {
          ...image,
          data: Uint8ClampedArray.from(image.data),
        });
      }
      default:
        throw unexpectedRequest('single-photo worker', request satisfies never);
    }
  };
}
