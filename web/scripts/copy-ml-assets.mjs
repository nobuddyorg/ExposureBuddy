// Copies the ONNX Runtime Web runtime from node_modules into public/ml/ before dev and build; the copies are not committed.
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The loader and the binary of ORT's plain Wasm build and of its WebGPU build; exposure/ml/runtimeSupport.ts picks one per device. */
export const RUNTIME_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

/** Copies `RUNTIME_FILES` from the package's `dist/` folder to `destination`; returns what it copied. */
export function copyRuntime(packageDirectory, destination) {
  mkdirSync(destination, { recursive: true });
  for (const file of RUNTIME_FILES)
    copyFileSync(
      resolve(packageDirectory, 'dist', file),
      resolve(destination, file),
    );
  return RUNTIME_FILES;
}

// Run by npm's `predev` and `prebuild`; imported, for its test, it only exports.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const web = resolve(fileURLToPath(import.meta.url), '../..');
  const copied = copyRuntime(
    resolve(web, 'node_modules/onnxruntime-web'),
    resolve(web, 'public/ml'),
  );
  console.log(`public/ml: copied ${copied.join(', ')}`);
}
