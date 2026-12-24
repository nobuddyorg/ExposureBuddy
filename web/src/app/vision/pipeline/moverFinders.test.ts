import { describe, expect, it } from 'vitest';

import { FINDER_BYTES, moverFinders } from './moverFinders';

const GIB = 1024 * 1024 * 1024;

describe('moverFinders', () => {
  it('searches on one worker where the model runs on the GPU', () => {
    expect(
      moverFinders({
        backend: 'webgpu',
        threads: 1,
        poolSize: 4,
        budgetBytes: 2 * GIB,
      }),
    ).toBe(1);
  });

  it('searches on two workers on Wasm, with a pool and a budget for both', () => {
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 3,
        budgetBytes: 2 * GIB,
      }),
    ).toBe(2);
  });

  // One pass on every core beats two on one core each, and holds one model instead of two.
  it('searches on one worker where the model has several threads', () => {
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 2,
        poolSize: 4,
        budgetBytes: 2 * GIB,
      }),
    ).toBe(1);
  });

  it('never takes more workers than the pool has', () => {
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 1,
        budgetBytes: 2 * GIB,
      }),
    ).toBe(1);
  });

  it('adds a worker only while its model takes at most a quarter of the budget', () => {
    const justEnough = 4 * FINDER_BYTES;
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 4,
        budgetBytes: justEnough,
      }),
    ).toBe(2);
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 4,
        budgetBytes: justEnough - 1,
      }),
    ).toBe(1);
  });

  it('keeps a phone that reports no memory, at 768 MiB, to one worker', () => {
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 4,
        budgetBytes: 0.75 * GIB,
      }),
    ).toBe(1);
  });

  it('stops at two however large the budget', () => {
    expect(
      moverFinders({
        backend: 'wasm',
        threads: 1,
        poolSize: 4,
        budgetBytes: 64 * GIB,
      }),
    ).toBe(2);
  });
});
