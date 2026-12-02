import { indices } from '../indices';
import type { Rect, RgbaImage } from '../types';
import { bilinearTaps, sampleBilinear } from './bilinear';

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
  const rows = bilinearTaps(resolution, region.height);
  const columns = bilinearTaps(resolution, region.width);
  for (const channel of CHANNELS) {
    const read = (y: number, x: number) =>
      image.data[
        ((region.y + y) * image.width + region.x + x) * RGBA + channel
      ];
    for (const y of indices(resolution)) {
      for (const x of indices(resolution)) {
        const value = sampleBilinear(read, rows[y], columns[x]) / 255;
        tensor[channel * plane + y * resolution + x] =
          (value - MEAN[channel]) / DEVIATION[channel];
      }
    }
  }
  return tensor;
}
