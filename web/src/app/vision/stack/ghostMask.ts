import { indices } from '../indices';
import type { GrayImage, Size } from '../types';
import { boxBlurInPlace } from './boxBlur';

/** Pixels per side of one mask cell: the mask costs a sixteenth of a byte per pixel of the result. */
export const MASK_CELL = 4;
/** A cell that keeps the composite as it is, ghosts and glow included. */
export const KEEP_GHOSTS = 255;
/** A cell that shows the background alone: the empty scene. */
export const EMPTY_SCENE = 0;
// Three box passes of one cell approximate a Gaussian of 1.4 cells, about 6 px, so a painted edge fades instead of cutting.
const FEATHER_RADIUS = 1;
const FEATHER_PASSES = 3;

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

/** `mask` as weights 0–1, blurred so a painted edge fades over a few cells; a uniform area stays exactly 0 or 1. */
export function featherMask(mask: GrayImage): Float32Array {
  const weights = Float32Array.from(mask.data, (value) => value / KEEP_GHOSTS);
  boxBlurInPlace(weights, mask, FEATHER_RADIUS, FEATHER_PASSES);
  return weights.map((weight) => Math.min(1, Math.max(0, weight)));
}

/** Fills `row` (one weight per pixel) with the weights of row `y` of a `size` picture. */
export type MaskRows = (y: number, row: Float32Array) => void;

/**
 * The feathered `mask` stretched over a `size` picture, one row at a time, bilinearly between cell centres and held at the edges.
 * Between equal cells the weight is that cell's exactly, so a mask of 1 multiplies by exactly 1.
 */
export function maskRows(mask: GrayImage, size: Size): MaskRows {
  // One value everywhere, as a result opens: feathering and stretching would give it back unchanged, so they are skipped.
  const first = mask.data[0];
  if (mask.data.every((cell) => cell === first)) {
    const weight = first / KEEP_GHOSTS;
    return (_y, row) => row.fill(weight);
  }
  const weights = featherMask(mask);
  const columns = cellSpans(size.width, mask.width);
  const rows = cellSpans(size.height, mask.height);
  const pixels = indices(size.width);
  const cells = indices(mask.width);
  // The cells' row between the two cell rows around y, once per row; each pixel then blends two of it.
  const between = new Float32Array(mask.width);
  return (y, row) => {
    const top = rows.near[y] * mask.width;
    const bottom = rows.far[y] * mask.width;
    const down = rows.fraction[y];
    for (const cell of cells)
      between[cell] = lerp(weights[top + cell], weights[bottom + cell], down);
    for (const x of pixels)
      row[x] = lerp(
        between[columns.near[x]],
        between[columns.far[x]],
        columns.fraction[x],
      );
  };
}

interface CellSpans {
  /** Per pixel, the cell whose centre is at or before it, and the next one (the same one at the far edge). */
  readonly near: Int32Array;
  readonly far: Int32Array;
  /** How far from `near`'s centre towards `far`'s, 0–1. */
  readonly fraction: Float64Array;
}

// Pixel p's centre falls at (p + 0.5) · cells / pixels − 0.5 in cell coordinates, whose integers are the cell centres.
function cellSpans(pixels: number, cells: number): CellSpans {
  const near = new Int32Array(pixels);
  const far = new Int32Array(pixels);
  const fraction = new Float64Array(pixels);
  for (const pixel of indices(pixels)) {
    const position = Math.max(0, ((pixel + 0.5) * cells) / pixels - 0.5);
    near[pixel] = Math.floor(position);
    far[pixel] = Math.min(near[pixel] + 1, cells - 1);
    fraction[pixel] = position - near[pixel];
  }
  return { near, far, fraction };
}

// The form start + (end − start) · t gives exactly `start` wherever start and end are equal.
function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}
