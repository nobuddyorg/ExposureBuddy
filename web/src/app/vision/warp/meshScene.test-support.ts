import { fractalNoise } from '../effects/noise';
import type { GrayImage } from '../types';

/** Where a scene point lands in a frame: (x, y) of the frame shows the scene at `toScene(x, y)`. */
export type SceneMapping = (x: number, y: number) => readonly [number, number];

const unmoved: SceneMapping = (x, y) => [x, y];

/**
 * A smooth, textured grey scene drawn through `toScene`, sampled exactly at every pixel, so a frame moved by a known field has no
 * resampling error of its own; `gain` and `offset` change its exposure.
 */
export function smoothScene(
  size: { readonly width: number; readonly height: number },
  options: {
    readonly toScene?: SceneMapping;
    readonly gain?: number;
    readonly offset?: number;
  } = {},
): GrayImage {
  const { toScene = unmoved, gain = 1, offset = 0 } = options;
  const { width, height } = size;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const [sceneX, sceneY] = toScene(x, y);
      const value = 30 + 190 * fractalNoise(sceneX / 7, sceneY / 7, 3);
      data[y * width + x] = Math.round(value * gain + offset);
    }
  return { width, height, data };
}
