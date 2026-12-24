import type { GrayImage, Rect, RgbaImage } from '../types';

/** Premultiplied RGBA floats, four per pixel on the 0–255 scale: the people lifted off the photo, to be moved and laid back. */
export interface Layer {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

export function emptyLayer(width: number, height: number): Layer {
  return { width, height, data: new Float32Array(width * height * 4) };
}

/** `image` where `coverage` says so: colour scaled by coverage, coverage kept as alpha. */
export function liftLayer(image: RgbaImage, coverage: GrayImage): Layer {
  const layer = emptyLayer(image.width, image.height);
  coverage.data.forEach((alpha, pixel) => {
    const scale = alpha / 255;
    const offset = pixel * 4;
    layer.data[offset] = image.data[offset] * scale;
    layer.data[offset + 1] = image.data[offset + 1] * scale;
    layer.data[offset + 2] = image.data[offset + 2] * scale;
    layer.data[offset + 3] = alpha;
  });
  return layer;
}

/** `layer` laid over `plate` inside `region`; outside it the plate is returned as it is. The result is opaque. */
export function composeOver(
  plate: RgbaImage,
  layer: Layer,
  region: Rect,
): RgbaImage {
  const data = Uint8ClampedArray.from(plate.data);
  for (let y = region.y; y < region.y + region.height; y += 1) {
    const start = (y * plate.width + region.x) * 4;
    for (let offset = start; offset < start + region.width * 4; offset += 4) {
      const behind = 1 - layer.data[offset + 3] / 255;
      data[offset] = layer.data[offset] + plate.data[offset] * behind;
      data[offset + 1] =
        layer.data[offset + 1] + plate.data[offset + 1] * behind;
      data[offset + 2] =
        layer.data[offset + 2] + plate.data[offset + 2] * behind;
      data[offset + 3] = 255;
    }
  }
  return { width: plate.width, height: plate.height, data };
}

/** `from` and `to` mixed per pixel: `from` where the mask is 0, `to` where it is 255. */
export function mixByMask(
  from: RgbaImage,
  to: RgbaImage,
  mask: GrayImage,
): RgbaImage {
  const data = Uint8ClampedArray.from(from.data);
  mask.data.forEach((value, pixel) => {
    const weight = value / 255;
    const red = pixel * 4;
    const green = red + 1;
    const blue = red + 2;
    data[red] = from.data[red] * (1 - weight) + to.data[red] * weight;
    data[green] = from.data[green] * (1 - weight) + to.data[green] * weight;
    data[blue] = from.data[blue] * (1 - weight) + to.data[blue] * weight;
  });
  return { width: from.width, height: from.height, data };
}
