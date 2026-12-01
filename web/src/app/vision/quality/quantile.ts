/** The `share`-quantile (0–1) of `values`, linear between the two nearest ranks; throws on an empty list. */
export function quantile(values: ArrayLike<number>, share: number): number {
  if (values.length === 0)
    throw new RangeError('A quantile needs at least one value.');
  const sorted = Float64Array.from(values).sort();
  const position = share * (sorted.length - 1);
  const lower = sorted[Math.floor(position)];
  const upper = sorted[Math.ceil(position)];
  return lower + (upper - lower) * (position - Math.floor(position));
}
