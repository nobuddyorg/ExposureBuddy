import { indices } from '../indices';
import type { Rect, Size } from '../types';

/** The two source samples a target sample lies between, and how far it is from the first. */
export interface BilinearTap {
  readonly low: number;
  readonly high: number;
  readonly fraction: number;
}

/** Half-pixel bilinear taps for `targetLength` samples spread over `sourceLength`, as torch's `interpolate(align_corners=False)` places them. */
export function bilinearTaps(
  targetLength: number,
  sourceLength: number,
): BilinearTap[] {
  const scale = sourceLength / targetLength;
  return indices(targetLength).map((target) => {
    const position = Math.min(
      sourceLength - 1,
      Math.max(0, (target + 0.5) * scale - 0.5),
    );
    const low = Math.floor(position);
    return {
      low,
      high: Math.min(sourceLength - 1, low + 1),
      fraction: position - low,
    };
  });
}

/** The value at `row`, `column` between the four source samples `read(y, x)` returns. */
export function sampleBilinear(
  read: (y: number, x: number) => number,
  row: BilinearTap,
  column: BilinearTap,
): number {
  const top =
    read(row.low, column.low) * (1 - column.fraction) +
    read(row.low, column.high) * column.fraction;
  const bottom =
    read(row.high, column.low) * (1 - column.fraction) +
    read(row.high, column.high) * column.fraction;
  return top * (1 - row.fraction) + bottom * row.fraction;
}

/** The taps of every row and every column of a stretched grid. */
export interface GridTaps {
  readonly rows: readonly BilinearTap[];
  readonly columns: readonly BilinearTap[];
}

/** The taps that stretch a grid of size `from` onto one of size `to`. */
export function gridTaps(from: Size, to: Size): GridTaps {
  return {
    rows: bilinearTaps(to.height, from.height),
    columns: bilinearTaps(to.width, from.width),
  };
}

/** Which of the stretched pixels read a sample inside `bounds` of the grid; of no width or height when they step over it. */
export function stretchedBounds(bounds: Rect, taps: GridTaps): Rect {
  const across = tapsReading(taps.columns, bounds.x, bounds.width);
  const down = tapsReading(taps.rows, bounds.y, bounds.height);
  return {
    x: across.start,
    y: down.start,
    width: across.count,
    height: down.count,
  };
}

/** The first of the `taps` that read one of the `length` samples from `first` on, and how many do; they lie side by side. */
function tapsReading(
  taps: readonly BilinearTap[],
  first: number,
  length: number,
): { readonly start: number; readonly count: number } {
  const reads = (tap: BilinearTap) =>
    tap.high >= first && tap.low < first + length;
  return { start: taps.findIndex(reads), count: taps.filter(reads).length };
}

/** Samples in a flat array, the one at row y and column x at `start + y · stride + x · step`, and the taps to stretch them onto. */
export interface Stretch extends GridTaps {
  readonly data: ArrayLike<number>;
  readonly start: number;
  readonly stride: number;
  readonly step: number;
}

/** Hands `take` every stretched row, top to bottom, in one array that is reused: exactly what `sampleBilinear` gives each pixel. */
export function stretchRows(
  stretch: Stretch,
  take: (row: Float64Array, y: number) => void,
): void {
  const { data, start, stride, step, rows, columns } = stretch;
  const row = new Float64Array(columns.length);
  for (const [y, down] of rows.entries()) {
    const above = start + down.low * stride;
    const below = start + down.high * stride;
    for (let x = 0; x < columns.length; x += 1) {
      const { low, high, fraction } = columns[x];
      const top =
        data[above + low * step] * (1 - fraction) +
        data[above + high * step] * fraction;
      const bottom =
        data[below + low * step] * (1 - fraction) +
        data[below + high * step] * fraction;
      row[x] = top * (1 - down.fraction) + bottom * down.fraction;
    }
    take(row, y);
  }
}
