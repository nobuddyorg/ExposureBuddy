import { indices } from '../indices';
import type { GrayImage, Rect } from '../types';

const HALF = 128;
/** The learned fill sees the picture at about this long edge (the Standard size) whatever the working size, so it reads the same context. */
export const FILL_LONG_EDGE = 1600;
/** A cell is at most this share of a crop's side, so the model sees at least an eighth of the side around what it fills. */
const CELL_SHARE = 0.75;

/** One pass of the model: the `crop` it sees, and the `cell` inside it whose unseen pixels that pass fills. */
export interface FillTile {
  readonly crop: Rect;
  readonly cell: Rect;
}

interface Span {
  readonly start: number;
  readonly length: number;
}

/** `length` cut into as few even cells as keep each within CELL_SHARE of `crop`; one cell when the whole length fits in a crop. */
function cellsAlong(length: number, crop: number): Span[] {
  const count =
    length <= crop ? 1 : Math.ceil(length / Math.floor(crop * CELL_SHARE));
  const edge = (part: number) => Math.floor((part * length) / count);
  return indices(count).map((part) => ({
    start: edge(part),
    length: edge(part + 1) - edge(part),
  }));
}

/** The crop of `side` centred on `cell`, moved inside [0, length); the whole length when it is shorter than a crop. */
function cropAround(cell: Span, side: number, length: number): Span {
  const crop = Math.min(side, length);
  const centred = Math.round(cell.start + cell.length / 2 - crop / 2);
  return { start: Math.min(length - crop, Math.max(0, centred)), length: crop };
}

function holeIn(holes: GrayImage, cell: Rect): boolean {
  return indices(cell.height).some((row) => {
    const start = (cell.y + row) * holes.width + cell.x;
    return holes.data
      .subarray(start, start + cell.width)
      .some((value) => value >= HALF);
  });
}

/**
 * The passes that fill every hole pixel (mask ≥ 128) of `holes` once, in reading order: the picture cut into cells, each seen
 * by a model of `modelSide`² through a crop around it as large as `modelSide` is at about the Standard scale. Cells without a
 * hole are skipped.
 */
export function fillTiles(holes: GrayImage, modelSide: number): FillTile[] {
  const longEdge = Math.max(holes.width, holes.height);
  const side = Math.round(modelSide * Math.max(1, longEdge / FILL_LONG_EDGE));
  const columns = cellsAlong(holes.width, side);
  return cellsAlong(holes.height, side).flatMap((row) =>
    columns.flatMap((column) => {
      const cell = {
        x: column.start,
        y: row.start,
        width: column.length,
        height: row.length,
      };
      if (!holeIn(holes, cell)) return [];
      const across = cropAround(column, side, holes.width);
      const down = cropAround(row, side, holes.height);
      const crop = {
        x: across.start,
        y: down.start,
        width: across.length,
        height: down.length,
      };
      return [{ crop, cell }];
    }),
  );
}
