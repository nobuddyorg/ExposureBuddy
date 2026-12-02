import { rowOf } from '../image/banded';
import type { CompositeParams, RgbaImage, StackResult } from '../types';
import { boxBlurInPlace } from './boxBlur';
import { maskRows } from './ghostMaskRows';

const GLOW_SCALE = 1.5;
const GLOW_BLUR_MARGIN = 6;
const BLUR_PASSES = 3;
const RGB = 3;
const RGBA = 4;
const OPAQUE = 255;

/**
 * Returns the composite `background + mask × (ghostStrength × blur(moved − background) + glow × 1.5 × blur(max(moved − background, 0)))`,
 * opaque, where `moved` is the mean, or the brightest value with `trails`, and `mask` the feathered ghost mask, 0–1.
 * One colour channel at a time, so only two single-channel float layers exist at once.
 */
export function composite(
  stack: StackResult,
  params: CompositeParams,
): RgbaImage {
  const { width, height } = stack;
  const background = stack.backgrounds[params.background];
  const moved = params.trails ? stack.brightest : stack.mean;
  const ghost = new Float32Array(width * height);
  const glowSource = new Float32Array(width * height);
  const strength = params.ghostStrength;
  const glowWeight = params.glow * GLOW_SCALE;
  const keepRow = new Float32Array(width);
  const fillKeepRow = maskRows(params.ghostMask, stack);
  // Opaque from the start; the channel passes below write red, green and blue only.
  const output = new Uint8ClampedArray(width * height * RGBA).fill(OPAQUE);
  for (let channel = 0; channel < RGB; channel += 1) {
    let pixel = 0;
    for (let y = 0; y < height; y += 1) {
      const movedRow = rowOf(moved, y);
      const backgroundRow = rowOf(background, y);
      for (let offset = channel; offset < movedRow.length; offset += RGB) {
        const difference = movedRow[offset] - backgroundRow[offset];
        ghost[pixel] = difference;
        glowSource[pixel] = Math.max(difference, 0);
        pixel += 1;
      }
    }
    // A blur whose weight is 0 cannot show, so it is not computed.
    if (strength !== 0)
      boxBlurInPlace(ghost, stack, params.ghostBlur, BLUR_PASSES);
    if (glowWeight !== 0)
      boxBlurInPlace(
        glowSource,
        stack,
        2 * params.ghostBlur + GLOW_BLUR_MARGIN,
        BLUR_PASSES,
      );
    pixel = 0;
    for (let y = 0; y < height; y += 1) {
      const backgroundRow = rowOf(background, y);
      fillKeepRow(y, keepRow);
      let x = 0;
      for (let offset = channel; offset < backgroundRow.length; offset += RGB) {
        // keep × strength first: at a weight of exactly 1 every product, and so the rounding, is the unmasked composite's.
        const keep = keepRow[x];
        output[pixel * RGBA + channel] = Math.round(
          backgroundRow[offset] +
            keep * strength * ghost[pixel] +
            keep * glowWeight * glowSource[pixel],
        );
        pixel += 1;
        x += 1;
      }
    }
  }
  return { width, height, data: output };
}
