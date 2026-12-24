import { describe, expect, it } from 'vitest';

import { probeInferenceBackend } from './probeInferenceBackend';

describe('probeInferenceBackend', () => {
  it('answers WebGPU where the browser hands out an adapter', async () => {
    const device = { gpu: { requestAdapter: async () => ({}) } };
    expect(await probeInferenceBackend(device)).toBe('webgpu');
  });

  it('answers Wasm where the browser has WebGPU but no adapter for it', async () => {
    const device = { gpu: { requestAdapter: async () => null } };
    expect(await probeInferenceBackend(device)).toBe('wasm');
  });

  it('answers Wasm where the browser has no WebGPU at all', async () => {
    expect(await probeInferenceBackend({})).toBe('wasm');
  });

  // A blocked GPU, or one the browser gave up on after a crash.
  it('answers Wasm where asking for an adapter fails', async () => {
    const device = {
      gpu: { requestAdapter: () => Promise.reject(new Error('blocked')) },
    };
    expect(await probeInferenceBackend(device)).toBe('wasm');
  });
});
