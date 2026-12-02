import { blendFill, featherWeights } from '../effects/fillBlend';
import { fillInput } from '../effects/fillInput';
import { fillTiles } from '../effects/fillTiles';
import type { GrayImage, RgbaImage } from '../types';
import type {
  FillPhase,
  FillRequest,
  FillWorkerResponse,
} from './fillProtocol';
import { transferablesOf, type Served } from './protocol';
import { unexpectedRequest } from './unexpectedRequest';

/** Pixels of the hole whose colour the model's takes over gradually from its edge inwards, at the working size. */
export const FEATHER_PIXELS = 3;

/** An opened inpainting model: square inputs of `side`², one pass at a time. */
export interface InpaintModel {
  readonly side: number;
  /** One pass: planar RGB in 0–1 and the mask (1 on the hole), both `side`²; answers planar RGB in 0–255. */
  run(image: Float32Array, mask: Float32Array): Promise<Float32Array>;
  /** Frees the model; it runs no more passes after. */
  release(): Promise<void>;
}

/** Fetches the model and its runtime from the app's own `assetBase` folder, reporting the bytes as they arrive, and opens it. */
export type OpenInpaintModel = (
  assetBase: string,
  onProgress: (loaded: number, total: number) => void,
) => Promise<InpaintModel>;

/**
 * Invents the holes of `image` with `model`, one tile after another in reading order, so each pass sees what the passes before it
 * filled; `onPass` hears how many of the passes are done. `image` is changed in place, inside the holes only.
 */
export async function learnedFill(
  model: InpaintModel,
  fill: { readonly image: RgbaImage; readonly holes: GrayImage },
  onPass: (done: number, total: number) => void,
): Promise<void> {
  const { image, holes } = fill;
  const weights = featherWeights(holes, FEATHER_PIXELS);
  const pending = { ...holes, data: Uint8Array.from(holes.data) };
  const tiles = fillTiles(holes, model.side);
  for (const [done, tile] of tiles.entries()) {
    onPass(done, tiles.length);
    const input = fillInput(image, pending, tile.crop, model.side);
    const output = await model.run(input.image, input.mask);
    blendFill(image, { tile, output, side: model.side }, { pending, weights });
  }
  onPass(tiles.length, tiles.length);
}

/** Answers the fill worker's one request over the model `openModel` opens; `postProgress` sends the download and the passes as they go. */
export function createFillService(
  openModel: OpenInpaintModel,
  postProgress: (message: FillWorkerResponse) => void,
): (request: FillRequest) => Promise<Served<FillWorkerResponse>> {
  return async (request) => {
    // One kind of request: anything else is a misrouted message.
    if (request.type !== 'fill')
      throw unexpectedRequest('fill service', request);
    const { id, image, holes, assetBase } = request;
    const progress = (phase: FillPhase) => (done: number, total: number) =>
      postProgress({ type: 'fill-progress', id, phase, done, total });
    const model = await openModel(assetBase, progress('model'));
    try {
      await learnedFill(model, { image, holes }, progress('fill'));
    } finally {
      await model.release();
    }
    const response: FillWorkerResponse = { type: 'filled', id, image, holes };
    return { response, transfer: transferablesOf(response) };
  };
}
