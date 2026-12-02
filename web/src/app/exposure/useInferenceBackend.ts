'use client';

import { useEffect, useState } from 'react';

import type { InferenceBackend } from '../vision/pipeline/moverFinders';

/** The part of `navigator` the probe reads; some browsers have no WebGPU at all. */
export interface GpuNavigator {
  readonly gpu?: { requestAdapter(): Promise<unknown> };
}

/** WebGPU where the browser hands out an adapter, else the Wasm fallback: the choice the model's runtime makes in its worker. */
export async function probeInferenceBackend(
  device: GpuNavigator,
): Promise<InferenceBackend> {
  const adapter = await device.gpu?.requestAdapter();
  return adapter ? 'webgpu' : 'wasm';
}

/** Where the model will run, once the browser was asked; until then WebGPU, which keeps the search for movers on one worker. */
export function useInferenceBackend(): InferenceBackend {
  const [backend, setBackend] = useState<InferenceBackend>('webgpu');
  useEffect(() => {
    void probeInferenceBackend(navigator).then(setBackend);
  }, []);
  return backend;
}
