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

/** Writes the mesh's shift along row `y` of an image of `size` into `shifts`, one value per column. */
export function meshRow(
  mesh: DisplacementMesh,
  at: { readonly size: Size; readonly y: number },
  shifts: { readonly dx: Float32Array; readonly dy: Float32Array },
): void {
  const { columns, rows } = mesh;
  const { size, y } = at;
  const vertical = nodeCoordinate(y, size.height, rows);
  const above = Math.floor(vertical);
  const below = Math.min(above + 1, rows - 1);
  const down = vertical - above;
  // The row of nodes is interpolated to this y first; each pixel then mixes its two neighbouring columns.
  const across = Float64Array.from({ length: 2 * columns }, (_, index) => {
    const values = index < columns ? mesh.dx : mesh.dy;
    const column = index % columns;
    const top = values[above * columns + column];
    return top + (values[below * columns + column] - top) * down;
  });
  for (const x of indices(size.width)) {
    const horizontal = nodeCoordinate(x, size.width, columns);
    const left = Math.floor(horizontal);
    const right = Math.min(left + 1, columns - 1);
    const fraction = horizontal - left;
    shifts.dx[x] = across[left] + (across[right] - across[left]) * fraction;
    shifts.dy[x] =
      across[columns + left] +
      (across[columns + right] - across[columns + left]) * fraction;
  }
}
