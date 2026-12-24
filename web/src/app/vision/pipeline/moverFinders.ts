/** Where the model runs: on the GPU, which serves one pass at a time, or on Wasm, in every worker that holds it. */
export type InferenceBackend = 'webgpu' | 'wasm';

/** What one more worker searching for movers holds, its own model and runtime: measured at about 230 MB in headless Chromium. */
export const FINDER_BYTES = 256 * 1024 * 1024;

/** A third worker searched no faster than two on four shared cores and held about 1.2 GB more. */
const MAX_FINDERS = 2;

/** How many workers search a burst for movers at once: one where the model runs on the GPU or on several threads, which fill the cores by themselves, else one per worker of the pool, while a quarter of the budget holds the extra models. */
export function moverFinders(device: {
  readonly backend: InferenceBackend;
  readonly threads: number;
  readonly poolSize: number;
  readonly budgetBytes: number;
}): number {
  if (device.backend === 'webgpu' || device.threads > 1) return 1;
  const affordable = 1 + Math.floor(device.budgetBytes / 4 / FINDER_BYTES);
  return Math.min(MAX_FINDERS, device.poolSize, affordable);
}
