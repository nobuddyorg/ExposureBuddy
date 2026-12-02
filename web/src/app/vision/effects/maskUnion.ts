import type { GrayImage } from '../types';

const HALF = 128;

/** Both masks at once, of one size: 255 where either is 128 or more, else 0. */
export function maskUnion(first: GrayImage, second: GrayImage): GrayImage {
  return {
    width: first.width,
    height: first.height,
    data: first.data.map((value, pixel) =>
      value >= HALF || second.data[pixel] >= HALF ? 255 : 0,
    ),
  };
}
