import { workerPoolSize } from '../../vision/pipeline/budget';
import type { InferenceBackend } from '../../vision/pipeline/moverFinders';

/** The part of a worker's global scope the detection runtime needs. */
export interface RuntimeScope {
  readonly WebAssembly?: { validate(bytes: BufferSource): boolean };
}

/** A module with one SIMD instruction (`i32x4.dot_i16x8_s`), the check ONNX Runtime Web itself makes before it loads. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28, 0,
  65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253,
  186, 1, 26, 11,
]);

/** Whether `scope` can run the detection: WebAssembly with SIMD, which its Wasm build needs even where WebGPU does the work. */
export function canRunDetection(scope: RuntimeScope): boolean {
  return scope.WebAssembly?.validate(SIMD_PROBE) === true;
}

/** The part of the page's or a worker's global scope that decides how many threads the model gets. */
export interface ThreadScope {
  readonly crossOriginIsolated?: boolean;
  readonly navigator: {
    readonly hardwareConcurrency?: number;
    readonly userAgent: string;
  };
}

/** Safari and every iOS browser: Chromium's user agent names AppleWebKit too, but with a Chrome version. */
function isWebKit(userAgent: string): boolean {
  return userAgent.includes('AppleWebKit/') && !userAgent.includes('Chrome/');
}

/** How many threads the model runs on: several only on Wasm, on an isolated page, and not on WebKit, where threads may fail to start (webkit.org/b/322883). */
export function inferenceThreads(
  backend: InferenceBackend,
  { crossOriginIsolated, navigator }: ThreadScope,
): number {
  const threaded =
    backend === 'wasm' &&
    crossOriginIsolated === true &&
    !isWebKit(navigator.userAgent);
  return threaded ? workerPoolSize(navigator.hardwareConcurrency) : 1;
}

/** One build of ONNX Runtime Web's Wasm in ml/: its loader script and its binary. */
interface RuntimeBuild {
  readonly loader: string;
  readonly binary: string;
}

/** Wasm alone, 14.8 MB. */
const PLAIN_BUILD: RuntimeBuild = {
  loader: 'ort-wasm-simd-threaded.mjs',
  binary: 'ort-wasm-simd-threaded.wasm',
};
/** WebGPU and Wasm in one, 28.7 MB. */
const WEBGPU_BUILD: RuntimeBuild = {
  loader: 'ort-wasm-simd-threaded.asyncify.mjs',
  binary: 'ort-wasm-simd-threaded.asyncify.wasm',
};

/** The builds that can run a model on `backend`, best first: a device that lost its GPU while offline may hold only the WebGPU one. */
export function runtimeBuilds(
  backend: InferenceBackend,
): readonly RuntimeBuild[] {
  return backend === 'webgpu' ? [WEBGPU_BUILD] : [PLAIN_BUILD, WEBGPU_BUILD];
}
