import type { SingleParams } from '../effects/effectParams';
import type { FoundInstances } from '../effects/instanceMask';
import type { SmearSum } from '../effects/smear';
import type { DetectionDetail } from '../effects/detectionDetail';
import type { GrayImage, Homography, RgbaImage, Size } from '../types';
import type { TrailSettings } from './trail';

/** What the detection worker says when its browser cannot run WebAssembly with SIMD; the coordinator maps it to its own failure. */
export const DETECTION_UNSUPPORTED_MESSAGE =
  'This browser has no WebAssembly with SIMD inside a Web Worker, which the people detection needs.';

/** The steps a single photo goes through before it can be rendered, in order. */
export type SingleStage = 'decode' | 'model' | 'detect' | 'prepare';

/** The two passes over a burst's photos when its movers are looked for. */
type MoversPhase = 'search' | 'trail';

export type SingleWorkerRequest =
  | {
      readonly type: 'single-prepare';
      readonly id: number;
      readonly file: Blob;
      /** The effect and the export run at the photo fitted to this long edge. */
      readonly longEdge: number;
      /** People are looked for in the photo fitted to this long edge, at most `longEdge`; the mask is then stretched to the output. */
      readonly detectionLongEdge: number;
      /** Absolute URL of the folder the model and the Wasm runtime are served from. */
      readonly assetBase: string;
      /** How hard the people are looked for. */
      readonly detail: DetectionDetail;
    }
  | {
      readonly type: 'single-render';
      readonly id: number;
      /** The effect, and the edit of who it covers; the worker rebuilds the mask when the edit is not the last one's. */
      readonly params: SingleParams;
    }
  | { readonly type: 'single-render-original'; readonly id: number }
  | {
      readonly type: 'single-downscale';
      readonly id: number;
      /** The prepared photo fitted to this long edge, for a preview worker to adopt. */
      readonly longEdge: number;
    }
  | {
      readonly type: 'single-adopt';
      readonly id: number;
      /** What a `single-downscaled` answered: this worker renders previews from it, as if it had prepared the photo itself. */
      readonly image: RgbaImage;
      /** What `single-prepared` answered: the people found, at the size they were looked for at. */
      readonly people: FoundInstances;
    }
  | {
      readonly type: 'movers-search';
      readonly id: number;
      /** Some photos of a burst, searched fitted to the alignment size, at most the long edge of `working`. */
      readonly files: readonly Blob[];
      readonly working: Size;
      readonly assetBase: string;
      readonly detail: DetectionDetail;
    }
  | {
      readonly type: 'movers-masks';
      readonly id: number;
      /** The photos of a burst in burst order, each with the transform that put it onto the reference at `working`. */
      readonly items: readonly {
        readonly file: Blob;
        readonly homography: Homography;
      }[];
      /** Which item is the reference: every other one is exposed like it. */
      readonly reference: number;
      readonly working: Size;
      /** What `movers-searched` answered for these items, in their order, from one worker or several. */
      readonly searched: MoversSearch;
      /** When set, a few frames also get their movers smeared along their paths at the working size; see `trail` in the answer. */
      readonly trail?: TrailSettings;
    }
  | {
      readonly type: 'movers-trail';
      readonly id: number;
      /** As in `movers-masks`, in the order the masks were found in. */
      readonly items: readonly {
        readonly file: Blob;
        readonly homography: Homography;
      }[];
      /** Which item is the reference: every other one is exposed like it. */
      readonly reference: number;
      readonly working: Size;
      /** What an earlier `movers-masked` answered for these items: the search is not done again. */
      readonly masks: readonly GrayImage[];
      readonly standing: readonly GrayImage[];
      readonly trail: TrailSettings;
    };

export type SingleWorkerResponse =
  | {
      readonly type: 'single-progress';
      readonly id: number;
      readonly stage: SingleStage;
      /** Bytes while the model downloads, else 0 of 1 at the start of a step; `total` 0 means the size is unknown. */
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly type: 'single-prepared';
      readonly id: number;
      readonly width: number;
      readonly height: number;
      /** Whether anyone was found; when not, nothing can be rendered. */
      readonly found: boolean;
      /** A copy of everyone found, at the size they were looked for at, in reading order; the edits number them so. */
      readonly people: FoundInstances;
    }
  | {
      readonly type: 'single-rendered';
      readonly id: number;
      readonly image: RgbaImage;
    }
  | {
      readonly type: 'single-downscaled';
      readonly id: number;
      readonly image: RgbaImage;
    }
  | { readonly type: 'single-adopted'; readonly id: number }
  | {
      readonly type: 'movers-progress';
      readonly id: number;
      /** `search`: photos searched for movers, of those this worker was given; then, with trails asked for, `trail`: photos smeared. */
      readonly phase: MoversPhase;
      /** Photos done so far in this phase, of `total`. */
      readonly done: number;
      readonly total: number;
    }
  | ({ readonly type: 'movers-searched'; readonly id: number } & MoversSearch)
  | {
      readonly type: 'movers-masked';
      readonly id: number;
      /** One per item, in order, laid over the reference: 255 where a person, a vehicle or an animal was found. */
      readonly masks: readonly GrayImage[];
      /** One per item, in order: where people stand about, which the trails may blur. */
      readonly standing: readonly GrayImage[];
      /** One per item, in order: the shadows beside that item's movers, darker than the background in that photo only. */
      readonly shadows: readonly GrayImage[];
      /** With `trail` asked for: the smeared movers of those frames added up, at the working size. */
      readonly trail?: MoversTrail;
    }
  | {
      readonly type: 'movers-trailed';
      readonly id: number;
      readonly trail: MoversTrail;
    };

/** Photos searched for movers: each as it was searched, and every detection the model outlined there, with its score. */
export interface MoversSearch {
  readonly images: readonly RgbaImage[];
  readonly found: readonly FoundInstances[];
}

/** The smeared movers of `frames` sampled frames added up, at the working size. */
export interface MoversTrail {
  readonly sum: SmearSum;
  readonly frames: number;
}
