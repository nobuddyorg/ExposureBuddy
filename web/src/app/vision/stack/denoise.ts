import { indices } from '../indices';
import { createBandedRgb, rowOf } from '../image/banded';
import type { BandedRgb, Size } from '../types';
import { boxBlurInPlace } from './boxBlur';

const RGB = 3;
const MAD_TO_SIGMA = 1.4826;
// A median of several noisy samples is noisier than their mean by about this factor.
const MEDIAN_PENALTY = 1.25;

/** Noise left in the long exposure, in levels, from which it is smoothed; below it the result is left exactly as stacked. */
export const DENOISE_FROM = 1.5;

/** How many noise levels of detail the smoothing may remove: the guided filter's regularisation is (this × noise)². */
export const DENOISE_STRENGTH = 1.5;

/**
 * The noise a burst of `frameCount` frames leaves in its stacked result, in 8-bit levels, from the histogram of the median absolute
 * deviations of a sample of its pixels (stackRows' `noise`): the typical deviation is the noise of one frame, and stacking divides it by
 * the square root of the frame count (times a penalty for the median). Zero for an empty histogram.
 */
export function stackedNoise(
  histogram: Uint32Array,
  frameCount: number,
): number {
  const total = histogram.reduce((sum, count) => sum + count, 0);
  if (frameCount < 1) return 0;
  let seen = 0;
  let deviation = 0;
  for (const level of indices(histogram.length)) {
    seen += histogram[level];
    if (seen * 2 >= total) {
      deviation = level;
      break;
    }
  }
  return (MAD_TO_SIGMA * deviation * MEDIAN_PENALTY) / Math.sqrt(frameCount);
}

/** How far the smoothing reaches, in pixels, for an image with this long edge: a pixel of noise grain grows with the picture. */
export function denoiseRadius(longEdge: number): number {
  return Math.max(1, Math.round(longEdge / 1500));
}

/**
 * The guided filter of He et al., the channel guiding itself: flat areas become their local mean, edges and texture stronger than
 * `√epsilon` stay. One box filter is a mean over a (2·radius + 1)² window.
 */
export function guidedFilter(
  channel: Float32Array,
  size: Size,
  radius: number,
  epsilon: number,
): Float32Array {
  const mean = channel.slice();
  const meanSquare = new Float32Array(channel.length);
  for (let pixel = 0; pixel < channel.length; pixel += 1)
    meanSquare[pixel] = channel[pixel] * channel[pixel];
  boxBlurInPlace(mean, size, radius, 1);
  boxBlurInPlace(meanSquare, size, radius, 1);
  // The slope and the offset of the filter take the place of the two means they are computed from.
  const offset = mean;
  const slope = meanSquare;
  for (let pixel = 0; pixel < channel.length; pixel += 1) {
    const average = mean[pixel];
    const variance = Math.max(0, meanSquare[pixel] - average * average);
    slope[pixel] = variance / (variance + epsilon);
    offset[pixel] = average - slope[pixel] * average;
  }
  boxBlurInPlace(slope, size, radius, 1);
  boxBlurInPlace(offset, size, radius, 1);
  for (let pixel = 0; pixel < channel.length; pixel += 1)
    offset[pixel] += slope[pixel] * channel[pixel];
  return offset;
}

/** `layer` with each colour channel smoothed by `guidedFilter` for noise of `noise` levels; a new image, the input is untouched. */
export function denoiseBanded(layer: BandedRgb, noise: number): BandedRgb {
  const { width, height } = layer;
  const radius = denoiseRadius(Math.max(width, height));
  const epsilon = (DENOISE_STRENGTH * noise) ** 2;
  const result = createBandedRgb(layer, layer.bandRows);
  const values = new Float32Array(width * height);
  for (let channel = 0; channel < RGB; channel += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = rowOf(layer, y);
      for (let x = 0; x < width; x += 1)
        values[y * width + x] = row[x * RGB + channel];
    }
    const smooth = guidedFilter(values, layer, radius, epsilon);
    for (let y = 0; y < height; y += 1) {
      const row = rowOf(result, y);
      for (let x = 0; x < width; x += 1)
        row[x * RGB + channel] = smooth[y * width + x];
    }
  }
  return result;
}
