import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { copyRuntime, RUNTIME_FILES } from './copy-ml-assets.mjs';

describe('copyRuntime', () => {
  it('copies the loaders and the binaries, and nothing else, to the destination', () => {
    const packageDirectory = mkdtempSync(join(tmpdir(), 'ort-'));
    mkdirSync(join(packageDirectory, 'dist'));
    for (const name of [...RUNTIME_FILES, 'ort-wasm-simd-threaded.jsep.wasm'])
      writeFileSync(join(packageDirectory, 'dist', name), `content of ${name}`);
    const destination = join(
      mkdtempSync(join(tmpdir(), 'ml-')),
      'nested',
      'ml',
    );

    const copied = copyRuntime(packageDirectory, destination);

    expect(copied).toEqual(RUNTIME_FILES);
    expect(readdirSync(destination).sort()).toEqual([...RUNTIME_FILES].sort());
    for (const name of RUNTIME_FILES)
      expect(readFileSync(join(destination, name), 'utf8')).toBe(
        `content of ${name}`,
      );
  });

  // The names exposure/ml/runtimeSupport.ts asks for.
  it("names the two files of ORT's plain build and the two of its WebGPU build", () => {
    expect(RUNTIME_FILES).toEqual([
      'ort-wasm-simd-threaded.mjs',
      'ort-wasm-simd-threaded.wasm',
      'ort-wasm-simd-threaded.asyncify.mjs',
      'ort-wasm-simd-threaded.asyncify.wasm',
    ]);
  });

  it('fails when the package lacks a file, rather than shipping an app that cannot find people', () => {
    const empty = mkdtempSync(join(tmpdir(), 'ort-'));
    mkdirSync(join(empty, 'dist'));
    expect(() => copyRuntime(empty, join(empty, 'out'))).toThrow(/ENOENT/);
  });
});
