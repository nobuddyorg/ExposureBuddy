import type { InferenceBackend } from '../../vision/pipeline/moverFinders';

/** The part of `navigator` the probe reads; some browsers have no WebGPU at all. */
export interface GpuNavigator {
  readonly gpu?: { requestAdapter(): Promise<unknown> };
}

/** WebGPU where the browser hands out an adapter, else Wasm, also where asking for one fails. */
export async function probeInferenceBackend(
  device: GpuNavigator,
): Promise<InferenceBackend> {
  if (!device.gpu) return 'wasm';
  return device.gpu.requestAdapter().then(
    (adapter) => (adapter ? 'webgpu' : 'wasm'),
    () => 'wasm',
  );
}
