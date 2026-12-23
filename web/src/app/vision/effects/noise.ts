/** A pseudo-random value in [0, 1) for an integer lattice point; the same point and seed always give the same value. */
function lattice(column: number, row: number, seed: number): number {
  let hash =
    Math.imul(column, 374761393) ^
    Math.imul(row, 668265263) ^
    Math.imul(seed, 2147483647);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Smooth noise in [0, 1]: lattice values blended with a smoothstep, so it has no creases. */
export function valueNoise(x: number, y: number, seed: number): number {
  const column = Math.floor(x);
  const row = Math.floor(y);
  const fx = smooth(x - column);
  const fy = smooth(y - row);
  const top =
    lattice(column, row, seed) * (1 - fx) + lattice(column + 1, row, seed) * fx;
  const bottom =
    lattice(column, row + 1, seed) * (1 - fx) +
    lattice(column + 1, row + 1, seed) * fx;
  return top * (1 - fy) + bottom * fy;
}

const OCTAVES = [
  { frequency: 1, weight: 4 },
  { frequency: 2, weight: 2 },
  { frequency: 4, weight: 1 },
] as const;

/** Three octaves of value noise, normalised to [0, 1]: big slow swirls with finer detail on them. */
export function fractalNoise(x: number, y: number, seed: number): number {
  return (
    (valueNoise(x, y, seed) * 4 +
      valueNoise(x * 2, y * 2, seed + 1) * 2 +
      valueNoise(x * 4, y * 4, seed + 2)) /
    7
  );
}

/** The samples of a row `noiseRows` fills: `length` ones from `start`, `scale` of them per lattice point of the first octave. */
export interface NoiseSpan {
  readonly start: number;
  readonly length: number;
  readonly scale: number;
}

/**
 * Fills `row` with `fractalNoise((start + i) / scale, y / scale, seed)`, exactly: neighbouring samples share their lattice
 * points, which are drawn once per row here.
 */
export function noiseRows(
  span: NoiseSpan,
  seed: number,
): (y: number, row: Float64Array) => void {
  const octaves = OCTAVES.map(({ frequency, weight }, index) =>
    octaveRows(span, { frequency, weight, seed: seed + index }),
  );
  return (y, row) => {
    row.fill(0);
    for (const add of octaves) add(y / span.scale, row);
    for (let at = 0; at < span.length; at += 1) row[at] /= 7;
  };
}

/** One octave of `noiseRows`: adds its weighted value noise for the row at `y` (in lattice points of the first octave) to `row`. */
function octaveRows(
  span: NoiseSpan,
  octave: {
    readonly frequency: number;
    readonly weight: number;
    readonly seed: number;
  },
): (y: number, row: Float64Array) => void {
  const { frequency, weight, seed } = octave;
  const { start, length, scale } = span;
  const at = (sample: number) => ((start + sample) / scale) * frequency;
  const firstColumn = Math.floor(at(0));
  const columns = Math.floor(at(length - 1)) - firstColumn + 2;
  const cells = new Int32Array(length);
  const across = new Float64Array(length);
  for (let sample = 0; sample < length; sample += 1) {
    const column = Math.floor(at(sample));
    cells[sample] = column - firstColumn;
    across[sample] = smooth(at(sample) - column);
  }
  const above = new Float64Array(columns);
  const below = new Float64Array(columns);
  return (y, row) => {
    const latticeRow = Math.floor(y * frequency);
    const down = smooth(y * frequency - latticeRow);
    for (let cell = 0; cell < columns; cell += 1) {
      above[cell] = lattice(firstColumn + cell, latticeRow, seed);
      below[cell] = lattice(firstColumn + cell, latticeRow + 1, seed);
    }
    for (let sample = 0; sample < length; sample += 1) {
      const cell = cells[sample];
      const fx = across[sample];
      const top = above[cell] * (1 - fx) + above[cell + 1] * fx;
      const bottom = below[cell] * (1 - fx) + below[cell + 1] * fx;
      row[sample] += (top * (1 - down) + bottom * down) * weight;
    }
  };
}
