import { indices } from '../indices';
import type { Rect, RgbaImage } from '../types';
import { gridTaps, stretchRows } from './bilinear';

/** ImageNet's per-channel mean and standard deviation, on 0–1 values, which the model was trained with. */
const MEAN = [0.485, 0.456, 0.406];
const DEVIATION = [0.229, 0.224, 0.225];
const CHANNELS = [0, 1, 2];
const RGBA = 4;

/** `region` of `image` stretched to `resolution`² (bilinear, no antialiasing), normalised, planar: all red, then green, then blue. */
export function toInputTensor(
  image: RgbaImage,
  region: Rect,
  resolution: number,
): Float32Array {
  const plane = resolution * resolution;
  const tensor = new Float32Array(CHANNELS.length * plane);
  const taps = gridTaps(region, { width: resolution, height: resolution });
  const places = indices(resolution);
  for (const channel of CHANNELS) {
    const mean = MEAN[channel];
    const deviation = DEVIATION[channel];
    stretchRows(
      {
        data: image.data,
        start: (region.y * image.width + region.x) * RGBA + channel,
        stride: image.width * RGBA,
        step: RGBA,
        ...taps,
      },
      (row, y) => {
        const line = channel * plane + y * resolution;
        for (const x of places)
          tensor[line + x] = (row[x] / 255 - mean) / deviation;
      },
    );
  }
  return tensor;
}
