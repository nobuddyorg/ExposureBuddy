import { toInputTensor } from '../../vision/effects/detectionInput';
import {
  findInstances,
  type InstanceChoice,
  type SegmentationOutputs,
} from '../../vision/effects/findInstances';
import {
  mergeInstances,
  preferCloseUps,
  readingOrder,
} from '../../vision/effects/instances';
import type {
  FoundInstances,
  InstanceMask,
} from '../../vision/effects/instanceMask';
import { detectionRegions } from '../../vision/effects/tiles';
import type { DetectionDetail } from '../../vision/effects/detectionDetail';
import type { SingleSteps } from '../../vision/pipeline/singleService';
import { DETECTION_UNSUPPORTED_MESSAGE } from '../../vision/pipeline/singleProtocol';
import { SEARCH_FLOOR } from '../../vision/pipeline/movingInstances';
import type { RgbaImage } from '../../vision/types';
import { canRunDetection, type RuntimeScope } from './runtimeSupport';

/** An opened instance segmenter: square inputs of `resolution`², one pass at a time. */
export interface SegmentationModel {
  readonly resolution: number;
  /** One pass over a planar `3 × resolution²` tensor. */
  run(input: Float32Array): Promise<SegmentationOutputs>;
  /** Frees the model; it runs no more passes after. */
  release(): Promise<void>;
}

/** Fetches the model and its runtime from the app's own `assetBase` folder, reporting the bytes as they arrive, and opens it. */
export type OpenModel = (
  assetBase: string,
  onProgress: (loaded: number, total: number) => void,
) => Promise<SegmentationModel>;

/** What a search keeps of the pass over the whole photo and of the passes over its tiles, and how the two become one list. */
interface Search {
  readonly whole: InstanceChoice;
  readonly closeUps: InstanceChoice;
  readonly merge: (
    whole: readonly InstanceMask[],
    closeUps: readonly InstanceMask[],
  ) => InstanceMask[];
}

/** RF-DETR-Seg keeps COCO's category ids as its class slots: 1 is a person. */
const PERSON: InstanceChoice = {
  classes: [1],
  minimumProbability: 0.3,
  // The model is less sure of what it sees small: under 512 of its 384² input pixels, a person counts from 0.25.
  small: { share: 512 / 384 ** 2, minimumProbability: 0.25 },
};
const PEOPLE: Search = {
  whole: PERSON,
  // A tile shows a statue of this size with a score between the two bars.
  closeUps: {
    ...PERSON,
    large: { share: 4096 / 384 ** 2, minimumProbability: 0.4 },
  },
  merge: preferCloseUps,
};
/** What can leave the scene between two shots: people, vehicles (bicycle to boat, no truck) and animals; a parked car stays. */
const MOVER: InstanceChoice = {
  classes: [1, 2, 3, 4, 5, 6, 7, 9, 16, 17, 18, 19, 20, 21],
  // Lower than for people, at any size: the burst's motion confirms or drops the unsure ones (movingInstances.ts).
  minimumProbability: SEARCH_FLOOR,
  small: { share: 0, minimumProbability: SEARCH_FLOOR },
};
const MOVERS: Search = {
  whole: MOVER,
  closeUps: MOVER,
  merge: (whole, closeUps) => mergeInstances([...whole, ...closeUps]),
};

type OnProgress = Parameters<SingleSteps['segmentPeople']>[1]['onProgress'];

/** What `search` finds in `image`: the model reads every region `detail` asks for, and an instance seen in two counts once. */
async function segmentRegions(
  model: SegmentationModel,
  image: RgbaImage,
  settings: {
    readonly search: Search;
    readonly detail: DetectionDetail;
    readonly onSection: (done: number, total: number) => void;
  },
): Promise<FoundInstances> {
  const { search, detail, onSection } = settings;
  const regions = detectionRegions(image, { detail, tile: model.resolution });
  const passes: InstanceMask[][] = [];
  for (const [index, region] of regions.entries()) {
    onSection(index, regions.length);
    const outputs = await model.run(
      toInputTensor(image, region, model.resolution),
    );
    // The first region is the whole photo.
    const choice = index === 0 ? search.whole : search.closeUps;
    passes.push(findInstances(outputs, { ...choice, region }));
  }
  const [whole, ...closeUps] = passes;
  const instances = search.merge(whole, closeUps.flat());
  onSection(regions.length, regions.length);
  return {
    width: image.width,
    height: image.height,
    instances: readingOrder(instances),
  };
}

/** The people and movers steps of the single-photo worker, over the model `openModel` opens; `scope` says whether it can run. */
export function createInstanceSegmenter(
  openModel: OpenModel,
  scope: RuntimeScope,
): Pick<SingleSteps, 'segmentPeople' | 'segmentMovers'> {
  // Opens the model after the support check and before anything is downloaded, runs `run` with it, and frees it again.
  const withModel = async <Result>(
    assetBase: string,
    onProgress: OnProgress,
    run: (model: SegmentationModel) => Promise<Result>,
  ): Promise<Result> => {
    if (!canRunDetection(scope)) throw new Error(DETECTION_UNSUPPORTED_MESSAGE);
    const model = await openModel(assetBase, (loaded, total) =>
      onProgress('model', loaded, total),
    );
    try {
      return await run(model);
    } finally {
      await model.release();
    }
  };

  return {
    segmentPeople: (image, { assetBase, detail, onProgress }) =>
      withModel(assetBase, onProgress, (model) =>
        segmentRegions(model, image, {
          search: PEOPLE,
          detail,
          onSection: (done, total) => onProgress('detect', done, total),
        }),
      ),
    segmentMovers: (images, { assetBase, detail, onFrame }) =>
      withModel(
        assetBase,
        () => {},
        async (model) => {
          const found: FoundInstances[] = [];
          for (const image of images) {
            found.push(
              await segmentRegions(model, image, {
                search: MOVERS,
                detail,
                onSection: () => {},
              }),
            );
            onFrame(found.length);
          }
          return found;
        },
      ),
  };
}
