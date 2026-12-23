import type { InferenceBackend } from '../../vision/pipeline/moverFinders';

/** How a model's session is opened on a backend, and freed again. */
interface SessionOpener<Session> {
  readonly open: (backend: InferenceBackend) => Promise<Session>;
  readonly release: (session: Session) => Promise<void>;
}

/** An opened model that survives losing the GPU. */
export interface ResilientModel<Session> {
  /** Runs `job`; one that fails on the GPU runs once more on Wasm, where the model then stays, so `job` must be repeatable. */
  run<Result>(job: (session: Session) => Promise<Result>): Promise<Result>;
  release(): Promise<void>;
}

/** Opens a model on `preferred`; a GPU that refuses it or fails later is given up for Wasm, whose own failures are thrown. */
export async function openWithFallback<Session>(
  preferred: InferenceBackend,
  { open, release }: SessionOpener<Session>,
): Promise<ResilientModel<Session>> {
  let backend = preferred;
  const openOnWasm = (gpuError: unknown): Promise<Session> => {
    if (backend === 'wasm') throw gpuError;
    console.warn('The model failed on WebGPU and moves to Wasm:', gpuError);
    backend = 'wasm';
    return open('wasm');
  };
  // A lost GPU's session may not be freeable; that must not hide why it was given up, nor cost a finished result.
  const free = (session: Session): Promise<void> =>
    release(session).catch((error: unknown) =>
      console.warn('Freeing a model failed:', error),
    );

  let session = await open(preferred).catch(openOnWasm);
  return {
    run: async (job) => {
      const current = session;
      try {
        return await job(current);
      } catch (error) {
        if (backend === 'webgpu') await free(current);
        session = await openOnWasm(error);
        return job(session);
      }
    },
    release: () => free(session),
  };
}
