import { editedMask, sameEdit } from '../effects/editedMask';
import type { SingleParams } from '../effects/effectParams';
import type { FoundInstances } from '../effects/instanceMask';
import { resizeMask } from '../effects/mask';
import { dilateMask } from '../effects/dilateMask';
import { NO_EDIT, type PeopleEdit } from '../effects/peopleEdit';
import {
  growRadius,
  prepareScene,
  renderScene,
  type Scene,
} from '../effects/render';
import { resizeRgba } from '../image/resize';
import { fitWithin } from '../image/fitWithin';
import type { GrayImage, RgbaImage } from '../types';

interface KeptScene {
  readonly grow: number;
  /** Null when the mask holds nobody: everyone left out or painted out. */
  readonly scene: Scene | null;
}

/** The photo at one size and the people found in it, with the scenes of the outline widths asked for lately. */
export interface Stage {
  readonly image: RgbaImage;
  /** What the model found, at the size it looked at: the edits are applied there, then stretched onto the image. */
  readonly found: FoundInstances;
  /** How many scenes are kept; at least one. */
  readonly capacity: number;
  /** The edit `mask` and `scenes` follow; a render with another one replaces all three. */
  edit: PeopleEdit;
  /** What the model found with `edit` applied, at the image's size, before any growing. */
  mask: GrayImage;
  /** Least lately used first. */
  scenes: KeptScene[];
}

const maskOf = (stage: Pick<Stage, 'image' | 'found'>, edit: PeopleEdit) =>
  resizeMask(editedMask(stage.found, edit), stage.image);

/** `image` with everyone in `found` lifted off, its scene at the outline the result opens with built now. */
export function createStage(
  image: RgbaImage,
  found: FoundInstances,
  capacity: number,
): Stage {
  const stage: Stage = {
    image,
    found,
    capacity,
    edit: NO_EDIT,
    mask: maskOf({ image, found }, NO_EDIT),
    scenes: [],
  };
  sceneAt(stage, 0);
  return stage;
}

/** The scene at outline width `grow`: kept from before or built now, and kept as the newest while the oldest beyond `capacity` goes. */
export function sceneAt(stage: Stage, grow: number): Scene | null {
  const { scenes } = stage;
  const index = scenes.findIndex((kept) => kept.grow === grow);
  const found =
    index >= 0
      ? scenes.splice(index, 1)[0]
      : {
          grow,
          scene: prepareScene(
            stage.image,
            dilateMask(stage.mask, growRadius(grow, stage.image)),
          ),
        };
  scenes.push(found);
  if (scenes.length > stage.capacity) scenes.shift();
  return found.scene;
}

/** Makes `edit` the stage's: a new one rebuilds the mask and lets every kept scene go. */
function applyEdit(stage: Stage, edit: PeopleEdit): void {
  if (sameEdit(stage.edit, edit)) return;
  stage.edit = edit;
  stage.mask = maskOf(stage, edit);
  stage.scenes = [];
}

/** `stage` rendered with `params`; the photo as it is, as a copy, when the edit leaves nobody under the effect. */
export function renderStage(stage: Stage, params: SingleParams): RgbaImage {
  applyEdit(stage, params.people);
  const scene = sceneAt(stage, params.grow);
  if (!scene)
    return { ...stage.image, data: Uint8ClampedArray.from(stage.image.data) };
  return renderScene(scene, params);
}

/** A copy of the photo fitted to `longEdge`, area-averaged: what a preview of `stage` is built from, with the same instances. */
export function downscaled(stage: Stage, longEdge: number): RgbaImage {
  const size = fitWithin(stage.image, longEdge);
  return resizeRgba(stage.image, { width: size.width, height: size.height });
}
