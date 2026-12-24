/** Sorts `values[0, count)` in place by insertion: a pixel's values over a burst are few and mostly close, where a call into the engine's sort costs more. */
export function sortBytes(values: Uint8Array, count: number): void {
  for (let index = 1; index < count; index += 1) {
    const value = values[index];
    let slot = index;
    while (slot > 0 && values[slot - 1] > value) {
      values[slot] = values[slot - 1];
      slot -= 1;
    }
    values[slot] = value;
  }
}

/** The rounded median of the ascending `sorted[from, to)`; an even count averages the two middle values. */
export function medianOfSorted(
  sorted: Uint8Array,
  from: number,
  to: number,
): number {
  return Math.round(
    (sorted[(from + to - 1) >> 1] + sorted[(from + to) >> 1]) / 2,
  );
}

/** The `rank`-th smallest (from 0) distance of the ascending `sorted[0, count)` from `center`. */
export function distanceAtRank(
  sorted: Uint8Array,
  count: number,
  at: { readonly center: number; readonly rank: number },
): number {
  const { center, rank } = at;
  let low = 0;
  let high = count - 1;
  // The farthest value of a sorted run lies at one of its ends, so dropping an end at a time leaves the rank + 1 nearest.
  while (high - low > rank) {
    if (center - sorted[low] > sorted[high] - center) low += 1;
    else high -= 1;
  }
  return Math.max(center - sorted[low], sorted[high] - center);
}
