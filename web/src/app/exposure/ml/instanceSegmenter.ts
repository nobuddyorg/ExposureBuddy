import { toInputTensor } from '../../vision/effects/detectionInput';
import {
  paintInstances,
  type InstanceChoice,
  type SegmentationOutputs,
} from '../../vision/effects/instances';
import {
  detectionRegions,
  type DetectionDetail,
} from '../../vision/effects/tiles';
import type { SingleSteps } from '../../vision/pipeline/singleService';
import { DETECTION_UNSUPPORTED_MESSAGE } from '../../vision/pipeline/singleProtocol';
import type { GrayImage, RgbaImage } from '../../vision/types';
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

/** RF-DETR-Seg keeps COCO's category ids as its class slots: 1 is a person. */
const PEOPLE: InstanceChoice = { classes: [1], minimumProbability: 0.3 };
/** What can leave the scene between two shots: people, vehicles (bicycle to boat, no truck) and animals; a parked car stays. */
const MOVERS: InstanceChoice = {
  classes: [1, 2, 3, 4, 5, 6, 7, 9, 16, 17, 18, 19, 20, 21],
  minimumProbability: 0.3,
};

type OnProgress = Parameters<SingleSteps['segmentPeople']>[1]['onProgress'];

/** What `choice` marks in `image`: the model reads every region `detail` asks for, and the instances found add up. */
async function segmentRegions(
  model: SegmentationModel,
  image: RgbaImage,
  settings: {
    readonly choice: InstanceChoice;
    readonly detail: DetectionDetail;
    readonly onSection: (done: number, total: number) => void;
  },
): Promise<GrayImage> {
  const { choice, detail, onSection } = settings;
  const regions = detectionRegions(image, { detail, tile: model.resolution });
  const mask = {
    width: image.width,
    height: image.height,
    data: new Uint8Array(image.width * image.height),
  };
  for (const [index, region] of regions.entries()) {
    onSection(index, regions.length);
    const outputs = await model.run(
      toInputTensor(image, region, model.resolution),
    );
    paintInstances(mask, outputs, { ...choice, region });
  }
  onSection(regions.length, regions.length);
  return mask;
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
          choice: PEOPLE,
          detail,
          onSection: (done, total) => onProgress('detect', done, total),
        }),
      ),
    segmentMovers: (images, { assetBase, detail, onFrame }) =>
      withModel(
        assetBase,
        () => {},
        async (model) => {
          const masks: GrayImage[] = [];
          for (const image of images) {
            masks.push(
              await segmentRegions(model, image, {
                choice: MOVERS,
                detail,
                onSection: () => {},
              }),
            );
            onFrame(masks.length);
          }
          return masks;
        },
      ),
  };
}
