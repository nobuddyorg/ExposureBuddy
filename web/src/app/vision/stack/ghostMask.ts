import { indices } from '../indices';
import type { GrayImage, Size } from '../types';

/** Pixels per side of one mask cell: the mask costs a sixteenth of a byte per pixel of the result. */
export const MASK_CELL = 4;
/** A cell that keeps the composite as it is, ghosts and glow included. */
export const KEEP_GHOSTS = 255;
/** A cell that shows the background alone: the empty scene. */
export const EMPTY_SCENE = 0;

/** The mask a result opens with: one cell, stretched over the whole picture, that keeps every ghost. */
export const GHOSTS_EVERYWHERE: GrayImage = {
  width: 1,
  height: 1,
  data: Uint8Array.of(KEEP_GHOSTS),
};

/** Fills the whole picture, or keeps the ghosts in one half and empties the other. */
export type MaskPreset = 'everywhere' | 'nowhere' | 'top' | 'bottom';

/** The grid a brush paints for a `size` result: one cell per MASK_CELL × MASK_CELL pixels, a partial cell at the far edges. */
export function maskGridSize(size: Size): Size {
  return {
    width: Math.ceil(size.width / MASK_CELL),
    height: Math.ceil(size.height / MASK_CELL),
  };
}

/** A `grid` mask filled by `preset`; with an odd height the middle row goes to the bottom half. */
export function presetMask(grid: Size, preset: MaskPreset): GrayImage {
  const data = new Uint8Array(grid.width * grid.height);
  const topRows = Math.floor(grid.height / 2);
  const fill = (start: number, end: number) =>
    data.fill(KEEP_GHOSTS, start * grid.width, end * grid.width);
  if (preset === 'everywhere') fill(0, grid.height);
  if (preset === 'top') fill(0, topRows);
  if (preset === 'bottom') fill(topRows, grid.height);
  return { ...grid, data };
}

/** `mask` stretched to `grid` by its nearest cell, as a new mask a brush may paint into. */
export function stretchMask(mask: GrayImage, grid: Size): GrayImage {
  const data = new Uint8Array(grid.width * grid.height);
  const columns = indices(grid.width);
  for (const y of indices(grid.height)) {
    const sourceRow = Math.floor((y * mask.height) / grid.height) * mask.width;
    for (const x of columns)
      data[y * grid.width + x] =
        mask.data[sourceRow + Math.floor((x * mask.width) / grid.width)];
  }
  return { ...grid, data };
}
