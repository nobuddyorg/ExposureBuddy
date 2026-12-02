import { unionMask } from '../effects/instances';
import type { FoundInstances } from '../effects/instanceMask';
import { maskCoverage } from '../effects/mask';
import type { DetectionDetail } from '../effects/detectionDetail';
import type { RgbaImage } from '../types';
import { PREVIEW_SCENES } from './preview';
import type { Served } from './protocol';
import { transferablesOf } from './protocol';
import { unexpectedRequest } from './unexpectedRequest';
import { createMoversService, type MoversSteps } from './singleMovers';
import type {
  SingleStage,
  SingleWorkerRequest,
  SingleWorkerResponse,
} from './singleProtocol';
import {
  createStage,
  downscaled,
  renderStage,
  type Stage,
} from './singleStage';

/** Fewer people pixels than this share of the photo are taken for noise in the segmenter's output, not for a person. */
export const MIN_PERSON_COVERAGE = 0.002;

/** The output-size photo keeps the scene of one outline width: another one costs as much memory as the photo four times over. */
const OUTPUT_SCENES = 1;

/** The browser-only steps, injected so the service runs in Node under test. */
export interface SingleSteps extends MoversSteps {
  /** The people in `image`, one mask each, in reading order; reports each stage with its progress as it goes. */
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
  ): Promise<FoundInstances>;
}

export type SingleService = (
  request: SingleWorkerRequest,
) => Promise<Served<SingleWorkerResponse>>;

type Request<Type extends SingleWorkerRequest['type']> = Extract<
  SingleWorkerRequest,
  { type: Type }
>;

/**
 * Answers the single-photo worker's requests: prepares one photo, then renders it with any effect and edit, as often as asked. A
 * second worker adopts a smaller copy of the photo and the people found and renders the previews, while the first renders the output.
 */
export function createSingleService(
  steps: SingleSteps,
  postProgress: (message: SingleWorkerResponse) => void,
): SingleService {
  let prepared: Stage | null = null;
  const movers = createMoversService(steps, postProgress);

  const served = (
    response: SingleWorkerResponse,
    transfer: ArrayBuffer[] = [],
  ): Served<SingleWorkerResponse> => ({ response, transfer });

  const preparedOrThrow = (): Stage => {
    if (!prepared) throw new Error('No photo with people has been prepared.');
    return prepared;
  };

  const rendered = (id: number, image: RgbaImage) =>
    served({ type: 'single-rendered', id, image }, transferablesOf(image));

  // The effect and the export run at the output size: the photo decoded again unless it already is, the mask stretched onto it.
  const atOutputSize = async (
    request: Request<'single-prepare'>,
    detected: { readonly seen: RgbaImage; readonly found: FoundInstances },
  ): Promise<Stage> => {
    const image =
      request.longEdge === request.detectionLongEdge
        ? detected.seen
        : await steps.decode(request.file, request.longEdge);
    return createStage(image, detected.found, OUTPUT_SCENES);
  };

  const prepare = async (request: Request<'single-prepare'>) => {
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
      maskCoverage(unionMask(found)) < MIN_PERSON_COVERAGE
        ? null
        : await atOutputSize(request, { seen, found });
    const { width, height } = prepared?.image ?? seen;
    return served({
      type: 'single-prepared',
      id,
      width,
      height,
      found: prepared !== null,
      people: found,
    });
  };

  // The preview's worker gets a copy: this one keeps rendering the output from its own.
  const downscale = ({ id, longEdge }: Request<'single-downscale'>) => {
    const image = downscaled(preparedOrThrow(), longEdge);
    return served(
      { type: 'single-downscaled', id, image },
      transferablesOf({ image }),
    );
  };

  const adopt = ({ id, image, people }: Request<'single-adopt'>) => {
    prepared = createStage(image, people, PREVIEW_SCENES);
    return served({ type: 'single-adopted', id });
  };

  return async (request) => {
    switch (request.type) {
      case 'movers-search':
        return movers.search(request);
      case 'movers-masks':
        return movers.findMovers(request);
      case 'movers-trail':
        return movers.trailAgain(request);
      case 'single-prepare':
        return prepare(request);
      case 'single-downscale':
        return downscale(request);
      case 'single-adopt':
        return adopt(request);
      case 'single-render':
        return rendered(
          request.id,
          renderStage(preparedOrThrow(), request.params),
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
