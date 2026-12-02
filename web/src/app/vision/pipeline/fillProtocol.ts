import type { GrayImage, RgbaImage } from '../types';

/** The fill worker's request: invent what no photo showed, with the learned inpainting model. */
export interface FillRequest {
  readonly type: 'fill';
  readonly id: number;
  /** The background at the working size, its holes already filled from their surroundings. */
  readonly image: RgbaImage;
  /** Where no photo showed the scene, the same size: ≥ 128 on the hole. */
  readonly holes: GrayImage;
  /** Absolute URL of the folder the model and the Wasm runtime are served from. */
  readonly assetBase: string;
}

/** The model's download (bytes), then the passes over the holes (sections of the picture). */
export type FillPhase = 'model' | 'fill';

export type FillWorkerResponse =
  | {
      readonly type: 'fill-progress';
      readonly id: number;
      readonly phase: FillPhase;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly type: 'filled';
      readonly id: number;
      /** The background with its holes invented by the model. */
      readonly image: RgbaImage;
      /** The holes as they were asked about: the area the model invented. */
      readonly holes: GrayImage;
    }
  | {
      readonly type: 'error';
      readonly id: number;
      readonly message: string;
    };
