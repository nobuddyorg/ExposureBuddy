import { scaleHomography } from '../geometry/homography';
import { dilateMask } from '../effects/dilateMask';
import type { FoundInstances } from '../effects/instanceMask';
import type { DetectionDetail } from '../effects/detectionDetail';
import { emptySmearSum } from '../effects/smear';
import { bandedFromRgba, toRgba } from '../image/banded';
import { applyToneCurve, estimateToneCurve } from '../stack/exposure';
import { warpRgba } from '../warp/warp';
import type {
  BandedRgb,
  GrayImage,
  Homography,
  RgbaImage,
  RowSpans,
  Size,
} from '../types';
import { ALIGNMENT_LONG_EDGE } from './budget';
import { spreadOut } from './blurFrames';
import { moverShadows, SHADOW_REACH_SHARE } from './moverShadows';
import { placeInstances, sortInstances } from './movingInstances';
import {
  completedFrom,
  frameDeviation,
  medianFrame,
  sceneHiddenIn,
  sceneMedian,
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

type MoversMasksRequest = Extract<
  SingleWorkerRequest,
  { type: 'movers-masks' }
>;

/** A photo laid onto the reference, and where on it the photo reaches. */
interface LaidPhoto {
  readonly image: RgbaImage;
  readonly spans: RowSpans;
}

/** The photo the others are laid onto, in the two forms the steps read it in. */
interface Reference {
  readonly image: RgbaImage;
  readonly banded: BandedRgb;
}

/** `photo` moved through `homography` onto `reference` and exposed like it, as the stack holds the frame; past its edges it shows the reference. */
function likeReference(
  photo: RgbaImage,
  homography: Homography,
  reference: Reference,
): LaidPhoto {
  const frame = warpRgba(photo, homography, reference.banded);
  applyToneCurve(frame, estimateToneCurve(frame, reference.banded));
  const { spans } = frame;
  return {
    image: completedFrom(reference.image, toRgba(frame.image), spans),
    spans,
  };
}

const asReference = (image: RgbaImage): Reference => ({
  image,
  banded: bandedFromRgba(image),
});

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
    request: Pick<MoversMasksRequest, 'items' | 'reference' | 'working'> & {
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
    const reference = asReference(
      await steps.decodeAt(items[request.reference].file, working),
    );
    for (const [done, index] of chosen.entries()) {
      const { file, homography } = items[index];
      // Exposed like the reference: a streak carries some of the ground around its mover onto the stack's background.
      const image =
        index === request.reference
          ? reference.image
          : likeReference(
              await steps.decodeAt(file, working),
              homography,
              reference,
            ).image;
      addTrailFrame(
        sum,
        {
          image,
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

  const findMovers = async (request: MoversMasksRequest) => {
    const { id, items, reference, working } = request;
    const { images, found } = request.searched;
    const onReference = (index: number) =>
      scaleHomography(
        items[index].homography,
        images[index].width / working.width,
      );
    // Judged at one exposure: a camera that metered a photo darker would otherwise move its statues and shade its ground.
    const base = asReference(images[reference]);
    const laid = images.map((image, index) =>
      likeReference(image, onReference(index), base),
    );
    const aligned = laid.map(({ image }) => image);
    const placed = found.map((instances, index) =>
      placeInstances(instances, onReference(index)),
    );
    const median = medianFrame(aligned);
    const change = temporalDeviation(aligned, median);
    const scene = sceneMedian(aligned, {
      median,
      hidden: placed.map((instances, index) =>
        sceneHiddenIn(
          laid[index].spans,
          instances.map(({ pixels }) => pixels),
          median,
        ),
      ),
    });
    // Each detection is judged on its own before any growing: a statue next to a walker stays out, a faint walker that moves comes in.
    const sorted = placed.map((instances, index) =>
      sortInstances(instances, {
        size: median,
        motion: frameDeviation(aligned[index], scene),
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
        { items, reference, working, trail },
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
