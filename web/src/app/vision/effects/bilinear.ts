import { indices } from '../indices';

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
