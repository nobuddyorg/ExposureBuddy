import type { EffectParams } from '../effects/effectParams';
import { dilateMask } from '../effects/mask';
import {
  growRadius,
  prepareScene,
  renderScene,
  type Scene,
} from '../effects/render';
import { fitWithin, resizeGray, resizeRgba } from '../image/resize';
import type { GrayImage, RgbaImage } from '../types';

interface KeptScene {
  readonly grow: number;
  readonly scene: Scene;
}

/** The photo and the people found in it at one size, with the scenes of the outline widths asked for lately. */
export interface Stage {
  readonly image: RgbaImage;
  /** What the model found, before any growing. */
  readonly mask: GrayImage;
  /** How many scenes are kept; at least one. */
  readonly capacity: number;
  /** Least lately used first; never empty. */
  readonly scenes: KeptScene[];
}

/** `image` with the people under `mask` lifted off, its scene at the outline the result opens with built; null when the mask is empty. */
export function createStage(
  image: RgbaImage,
  mask: GrayImage,
  capacity: number,
): Stage | null {
  const scene = prepareScene(image, mask);
  return scene && { image, mask, capacity, scenes: [{ grow: 0, scene }] };
}

/** The scene at outline width `grow`: kept from before or built now, and kept as the newest while the oldest beyond `capacity` goes. */
export function sceneAt(stage: Stage, grow: number): Scene {
  const { scenes } = stage;
  const index = scenes.findIndex((kept) => kept.grow === grow);
  const found =
    index >= 0
      ? scenes.splice(index, 1)[0]
      : {
          grow,
          scene:
            prepareScene(
              stage.image,
              dilateMask(stage.mask, growRadius(grow, stage.image)),
            ) ??
            // Growing a mask that has people never empties it, so the fallback is never used.
            scenes[scenes.length - 1].scene,
        };
  scenes.push(found);
  if (scenes.length > stage.capacity) scenes.shift();
  return found.scene;
}

/** `stage` rendered with `params`. */
export function renderStage(stage: Stage, params: EffectParams): RgbaImage {
  return renderScene(sceneAt(stage, params.grow), params);
}

/** Copies of the photo and the mask fitted to `longEdge`, area-averaged: what a preview of `stage` is built from. */
export function downscaled(
  stage: Stage,
  longEdge: number,
): { readonly image: RgbaImage; readonly mask: GrayImage } {
  const size = fitWithin(stage.image, longEdge);
  const target = { width: size.width, height: size.height };
  return {
    image: resizeRgba(stage.image, target),
    mask: resizeGray(stage.mask, target),
  };
}
