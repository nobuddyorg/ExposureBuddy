import { indices } from '../indices';
import type { Size } from '../types';

/**
 * What the homography left: a grid of shifts over the reference, one node at the centre of each tile. The reference's pixel p shows
 * what the frame, warped by the homography alone, shows at p + d(p), d interpolated bilinearly between the nodes and held at the
 * outer nodes' values beyond them.
 */
export interface DisplacementMesh {
  readonly columns: number;
  readonly rows: number;
  /** Per node, row by row, in working pixels. */
  readonly dx: Float32Array;
  readonly dy: Float32Array;
}

/** A mesh of `columns` × `rows` nodes that shifts nothing. */
export function flatMesh(columns = 1, rows = 1): DisplacementMesh {
  return {
    columns,
    rows,
    dx: new Float32Array(columns * rows),
    dy: new Float32Array(columns * rows),
  };
}

/** Whether `mesh` shifts nothing, so a warp may follow the homography alone. */
export function isFlat(mesh: DisplacementMesh): boolean {
  return (
    mesh.dx.every((value) => value === 0) &&
    mesh.dy.every((value) => value === 0)
  );
}

/** Where pixel `at` of `extent` pixels lies among `count` tile-centred nodes, in node units, clamped to the outer nodes. */
export function nodeCoordinate(
  at: number,
  extent: number,
  count: number,
): number {
  const position = ((at + 0.5) * count) / extent - 0.5;
  return Math.min(Math.max(position, 0), count - 1);
}

/** The pixel at the centre of tile `node` of `count` tiles over `extent` pixels: where nodeCoordinate gives `node`. */
export function nodeCentre(
  node: number,
  extent: number,
  count: number,
): number {
  return ((node + 0.5) * extent) / count - 0.5;
}

/** Writes the mesh's shift along row `y` into `shifts`, one value per column. */
export type MeshRows = (
  y: number,
  shifts: { readonly dx: Float32Array; readonly dy: Float32Array },
) => void;

/** The rows of `mesh` stretched over an image of `size`; where each column lies among the nodes is worked out once for all of them. */
export function meshRows(mesh: DisplacementMesh, size: Size): MeshRows {
  const { columns, rows, dx, dy } = mesh;
  const nodes = indices(columns);
  const pixels = indices(size.width);
  const left = Int32Array.from(pixels, (x) =>
    Math.floor(nodeCoordinate(x, size.width, columns)),
  );
  const right = left.map((node) => Math.min(node + 1, columns - 1));
  const fraction = Float64Array.from(
    pixels,
    (x) => nodeCoordinate(x, size.width, columns) - left[x],
  );
  const acrossX = new Float64Array(columns);
  const acrossY = new Float64Array(columns);
  return (y, shifts) => {
    const vertical = nodeCoordinate(y, size.height, rows);
    const above = Math.floor(vertical);
    const below = Math.min(above + 1, rows - 1);
    const down = vertical - above;
    // The row of nodes is interpolated to this y first; each pixel then mixes its two neighbouring columns.
    for (const node of nodes) {
      const top = above * columns + node;
      const bottom = below * columns + node;
      acrossX[node] = dx[top] + (dx[bottom] - dx[top]) * down;
      acrossY[node] = dy[top] + (dy[bottom] - dy[top]) * down;
    }
    for (const x of pixels) {
      const near = left[x];
      const far = right[x];
      const along = fraction[x];
      shifts.dx[x] = acrossX[near] + (acrossX[far] - acrossX[near]) * along;
      shifts.dy[x] = acrossY[near] + (acrossY[far] - acrossY[near]) * along;
    }
  };
}
