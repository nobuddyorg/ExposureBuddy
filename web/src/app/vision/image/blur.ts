import type { GrayImage } from '../types';
import { indices } from '../indices';

/** Returns `image` box-blurred with a (2·radius + 1)² window, edges replicated; radius 0 is a copy. */
export function boxBlurGray(image: GrayImage, radius: number): GrayImage {
  const { width, height, data } = image;
  if (radius === 0) return { width, height, data: data.slice() };
  const rowSums = new Uint32Array(width * height);
  for (const y of indices(height))
    slidingRowSum(data, rowSums, { start: y * width, length: width, radius });
  const windowArea = (2 * radius + 1) * (2 * radius + 1);
  const blurred = new Uint8Array(width * height);
  const columns = indices(width);
  // The window's sum per column, slid down one row at a time: rows are walked in memory order.
  const sums = new Uint32Array(width);
  const rowAt = (y: number) => clampIndex(y, height - 1) * width;
  for (const offset of indices(2 * radius + 1)) {
    const row = rowAt(offset - radius);
    for (const x of columns) sums[x] += rowSums[row + x];
  }
  for (const y of indices(height)) {
    const target = y * width;
    const entering = rowAt(y + radius + 1);
    const leaving = rowAt(y - radius);
    for (const x of columns) {
      blurred[target + x] = Math.round(sums[x] / windowArea);
      sums[x] += rowSums[entering + x] - rowSums[leaving + x];
    }
  }
  return { width, height, data: blurred };
}

interface Line {
  readonly start: number;
  readonly length: number;
  readonly radius: number;
}

// Writes, for every position on the row, the sum of the 2·radius + 1 samples around it with indices clamped to the row.
function slidingRowSum(
  input: Uint8Array,
  output: Uint32Array,
  line: Line,
): void {
  const { start, length, radius } = line;
  const last = length - 1;
  let sum = 0;
  for (let offset = -radius; offset <= radius; offset += 1) {
    sum += input[start + clampIndex(offset, last)];
  }
  output[start] = sum;
  for (let position = 1; position <= last; position += 1) {
    const entering = clampIndex(position + radius, last);
    const leaving = clampIndex(position - radius - 1, last);
    sum += input[start + entering] - input[start + leaving];
    output[start + position] = sum;
  }
}

function clampIndex(index: number, last: number): number {
  return Math.min(Math.max(index, 0), last);
}
