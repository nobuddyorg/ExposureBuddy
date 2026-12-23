import type { InferenceBackend } from '../../vision/pipeline/moverFinders';

/** The part of `navigator` the probe reads; some browsers have no WebGPU at all. */
export interface GpuNavigator {
  readonly gpu?: { requestAdapter(): Promise<unknown> };
}

/** WebGPU where the browser hands out an adapter, else Wasm, also where asking for one fails. */
export async function probeInferenceBackend(
  device: GpuNavigator,
): Promise<InferenceBackend> {
  try {
    const adapter = await device.gpu?.requestAdapter();
    return adapter ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}
