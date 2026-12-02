// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  probeInferenceBackend,
  useInferenceBackend,
} from './useInferenceBackend';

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
});

describe('useInferenceBackend', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'gpu');
  });

  it('assumes WebGPU until the browser was asked, then answers what it said', async () => {
    const { result } = renderHook(() => useInferenceBackend());
    expect(result.current).toBe('webgpu');
    await act(async () => {});
    expect(result.current).toBe('wasm');
  });

  it('stays with WebGPU where the browser has an adapter', async () => {
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => ({}) },
      configurable: true,
    });
    const { result } = renderHook(() => useInferenceBackend());
    await act(async () => {});
    expect(result.current).toBe('webgpu');
  });
});
