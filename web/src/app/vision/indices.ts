/** Returns `0, step, 2·step, …` below `count`: the rows or samples a kernel walks, listed once so no loop needs a bound. */
export function indices(count: number, step = 1): number[] {
  const length = Math.max(0, Math.ceil(count / step));
  const list = new Array<number>(length);
  for (let index = 0; index < length; index += 1) list[index] = index * step;
  return list;
}
