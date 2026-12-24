'use client';

import { useEffect, useState } from 'react';

import type { InferenceBackend } from '../vision/pipeline/moverFinders';
import { probeInferenceBackend } from './ml/probeInferenceBackend';

/** Where the model will run, once the browser was asked; until then WebGPU, which keeps the search for movers on one worker. */
export function useInferenceBackend(): InferenceBackend {
  const [backend, setBackend] = useState<InferenceBackend>('webgpu');
  useEffect(() => {
    void probeInferenceBackend(navigator).then(setBackend);
  }, []);
  return backend;
}
