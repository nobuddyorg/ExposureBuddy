// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useInferenceBackend } from './useInferenceBackend';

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
