// Spike #62 (throwaway), browser-only: `new URL(..., import.meta.url)` makes Turbopack bundle the worker as its own chunk.
export function startRfdetrWorker(): Worker {
  return new Worker(
    new URL('../../../workers/rfdetr.worker.ts', import.meta.url),
    {
      type: 'module',
    },
  );
}
